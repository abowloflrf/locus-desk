//! Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) delivery and subscription storage.

use std::time::Duration;

use base64::{
    Engine as _,
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
};
use ring::{
    aead::{AES_128_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
    agreement::{self, EphemeralPrivateKey, UnparsedPublicKey, agree_ephemeral},
    hkdf::{self, HKDF_SHA256, KeyType},
    rand::{SecureRandom, SystemRandom},
    signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair},
};
use serde::Serialize;
use sqlx::{FromRow, SqlitePool};
use ulid::Ulid;
use url::Url;

use crate::error::{AppError, AppResult};

const VAPID_EXPIRATION_SECS: i64 = 12 * 60 * 60;
const PUSH_TTL_SECS: &str = "86400";
const PUSH_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_ERROR_BODY_BYTES: usize = 512;
const MAX_ENDPOINT_CHARS: usize = 2048;
const MAX_SUBSCRIPTIONS_PER_USER: i64 = 20;
const MAX_TITLE_BYTES: usize = 120;
const MAX_BODY_BYTES: usize = 2_800;
const AES128GCM_RECORD_SIZE: u32 = 4096;

#[derive(Clone, Debug, FromRow)]
pub struct VapidKeys {
    pub public_key: String,
    pub private_key: String,
}

#[derive(Clone, Debug, FromRow)]
struct PushSubscriptionRow {
    id: i64,
    endpoint: String,
    p256dh: String,
    auth: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct NotificationPayload {
    pub title: String,
    pub body: String,
    pub url: String,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryReport {
    pub sent: usize,
    pub failed: usize,
    pub removed: usize,
}

impl NotificationPayload {
    pub fn for_article_summary(uid: &str, title: &str, markdown_summary: &str) -> Self {
        let clean_title = title.trim();
        let title = if clean_title.is_empty() {
            "Saved article".to_owned()
        } else {
            truncate_utf8_with_ellipsis(clean_title, MAX_TITLE_BYTES)
        };
        let plain = format_summary_for_push(markdown_summary);
        let body = truncate_utf8_with_ellipsis(&plain, MAX_BODY_BYTES);
        Self {
            title,
            body,
            url: format!("/library/{uid}"),
        }
    }

    pub fn test_notification() -> Self {
        Self {
            title: "Locus Desk".to_owned(),
            body: "Push notifications are active on this device.".to_owned(),
            url: "/settings".to_owned(),
        }
    }
}

pub async fn ensure_vapid_keys(pool: &SqlitePool, now: i64) -> AppResult<VapidKeys> {
    if let Some(existing) = fetch_vapid_keys(pool).await? {
        return Ok(existing);
    }
    let generated = generate_vapid_keys()?;
    sqlx::query(
        r#"
        INSERT OR IGNORE INTO push_vapid_keys (id, public_key, private_key, created_at)
        VALUES (1, ?, ?, ?)
        "#,
    )
    .bind(&generated.public_key)
    .bind(&generated.private_key)
    .bind(now)
    .execute(pool)
    .await?;

    fetch_vapid_keys(pool)
        .await?
        .ok_or_else(|| AppError::Internal("VAPID keys could not be loaded".to_owned()))
}

async fn fetch_vapid_keys(pool: &SqlitePool) -> AppResult<Option<VapidKeys>> {
    Ok(sqlx::query_as::<_, VapidKeys>(
        "SELECT public_key, private_key FROM push_vapid_keys WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?)
}

fn generate_vapid_keys() -> AppResult<VapidKeys> {
    let rng = SystemRandom::new();
    let pkcs8 = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &rng)
        .map_err(|_| AppError::Internal("failed to generate VAPID keypair".to_owned()))?;
    let pair = EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, pkcs8.as_ref(), &rng)
        .map_err(|_| AppError::Internal("failed to load generated VAPID keypair".to_owned()))?;
    Ok(VapidKeys {
        public_key: URL_SAFE_NO_PAD.encode(pair.public_key().as_ref()),
        private_key: URL_SAFE_NO_PAD.encode(pkcs8.as_ref()),
    })
}

pub async fn subscription_count(
    pool: &SqlitePool,
    workspace_id: i64,
    user_id: i64,
) -> AppResult<i64> {
    Ok(sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM push_subscriptions WHERE workspace_id = ? AND user_id = ?",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_one(pool)
    .await?)
}

pub async fn upsert_subscription(
    pool: &SqlitePool,
    workspace_id: i64,
    user_id: i64,
    endpoint: &str,
    p256dh: &str,
    auth: &str,
    now: i64,
) -> AppResult<i64> {
    let endpoint = validate_endpoint(endpoint)?;
    let p256dh_bytes = decode_base64url(p256dh)?;
    if p256dh_bytes.len() != 65 || p256dh_bytes[0] != 0x04 {
        return Err(AppError::validation(
            "Invalid push subscription public key.",
        ));
    }
    let auth_bytes = decode_base64url(auth)?;
    if auth_bytes.len() != 16 {
        return Err(AppError::validation(
            "Invalid push subscription auth secret.",
        ));
    }
    let p256dh_norm = URL_SAFE_NO_PAD.encode(&p256dh_bytes);
    let auth_norm = URL_SAFE_NO_PAD.encode(&auth_bytes);

    let mut transaction = pool.begin().await?;
    let existing = sqlx::query_scalar::<_, Option<i64>>(
        "SELECT id FROM push_subscriptions WHERE endpoint = ?",
    )
    .bind(&endpoint)
    .fetch_optional(&mut *transaction)
    .await?
    .flatten();

    if existing.is_none() {
        let count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM push_subscriptions WHERE workspace_id = ? AND user_id = ?",
        )
        .bind(workspace_id)
        .bind(user_id)
        .fetch_one(&mut *transaction)
        .await?;
        if count >= MAX_SUBSCRIPTIONS_PER_USER {
            return Err(AppError::conflict(
                "You can register at most 20 push notification devices.",
            ));
        }
    }

    sqlx::query(
        r#"
        INSERT INTO push_subscriptions (uid, workspace_id, user_id, endpoint, p256dh, auth, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (endpoint) DO UPDATE SET
          workspace_id = excluded.workspace_id,
          user_id = excluded.user_id,
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          created_at = excluded.created_at
        "#,
    )
    .bind(Ulid::generate().to_string())
    .bind(workspace_id)
    .bind(user_id)
    .bind(&endpoint)
    .bind(&p256dh_norm)
    .bind(&auth_norm)
    .bind(now)
    .execute(&mut *transaction)
    .await?;

    let count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM push_subscriptions WHERE workspace_id = ? AND user_id = ?",
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_one(&mut *transaction)
    .await?;
    transaction.commit().await?;
    Ok(count)
}

pub async fn delete_subscription(
    pool: &SqlitePool,
    workspace_id: i64,
    user_id: i64,
    endpoint: &str,
) -> AppResult<i64> {
    sqlx::query(
        "DELETE FROM push_subscriptions WHERE workspace_id = ? AND user_id = ? AND endpoint = ?",
    )
    .bind(workspace_id)
    .bind(user_id)
    .bind(endpoint.trim())
    .execute(pool)
    .await?;
    subscription_count(pool, workspace_id, user_id).await
}

pub async fn send_to_user(
    pool: &SqlitePool,
    workspace_id: i64,
    user_id: i64,
    vapid_subject: &str,
    payload: &NotificationPayload,
    now_ms: i64,
) -> AppResult<DeliveryReport> {
    let subscriptions = sqlx::query_as::<_, PushSubscriptionRow>(
        r#"
        SELECT id, endpoint, p256dh, auth
        FROM push_subscriptions
        WHERE workspace_id = ? AND user_id = ?
        ORDER BY created_at DESC, id DESC
        "#,
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    if subscriptions.is_empty() {
        return Ok(DeliveryReport::default());
    }

    let vapid = ensure_vapid_keys(pool, now_ms).await?;
    let payload_bytes = serde_json::to_vec(payload).map_err(|error| {
        AppError::Internal(format!("failed to serialize push payload: {error}"))
    })?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(PUSH_TIMEOUT)
        .build()
        .map_err(|error| {
            AppError::Internal(format!("failed to build push HTTP client: {error}"))
        })?;
    let now_secs = now_ms / 1_000;

    let mut report = DeliveryReport::default();
    for subscription in subscriptions {
        match deliver_one(
            &client,
            &vapid,
            vapid_subject,
            &subscription,
            &payload_bytes,
            now_secs,
        )
        .await
        {
            DeliveryOutcome::Sent => report.sent += 1,
            DeliveryOutcome::Expired => {
                sqlx::query("DELETE FROM push_subscriptions WHERE id = ?")
                    .bind(subscription.id)
                    .execute(pool)
                    .await?;
                report.removed += 1;
            }
            DeliveryOutcome::Failed(reason) => {
                tracing::warn!(
                    subscription_id = subscription.id,
                    host = %endpoint_host(&subscription.endpoint),
                    reason = %reason,
                    "push notification delivery failed"
                );
                report.failed += 1;
            }
        }
    }
    Ok(report)
}

enum DeliveryOutcome {
    Sent,
    Expired,
    Failed(String),
}

async fn deliver_one(
    client: &reqwest::Client,
    vapid: &VapidKeys,
    vapid_subject: &str,
    subscription: &PushSubscriptionRow,
    payload: &[u8],
    now_secs: i64,
) -> DeliveryOutcome {
    let audience = match endpoint_audience(&subscription.endpoint) {
        Ok(aud) => aud,
        Err(error) => return DeliveryOutcome::Failed(error.to_string()),
    };
    let authorization = match build_vapid_authorization(vapid, vapid_subject, &audience, now_secs) {
        Ok(header) => header,
        Err(error) => return DeliveryOutcome::Failed(error.to_string()),
    };
    let ua_public = match decode_base64url(&subscription.p256dh) {
        Ok(bytes) => bytes,
        Err(error) => return DeliveryOutcome::Failed(error.to_string()),
    };
    let auth_secret = match decode_base64url(&subscription.auth) {
        Ok(bytes) => bytes,
        Err(error) => return DeliveryOutcome::Failed(error.to_string()),
    };
    let encrypted = match encrypt_aes128gcm(&ua_public, &auth_secret, payload) {
        Ok(body) => body,
        Err(error) => return DeliveryOutcome::Failed(error.to_string()),
    };

    let response = match client
        .post(&subscription.endpoint)
        .header("Authorization", authorization)
        .header("Content-Encoding", "aes128gcm")
        .header("Content-Type", "application/octet-stream")
        .header("TTL", PUSH_TTL_SECS)
        .header("Urgency", "normal")
        .body(encrypted)
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => return DeliveryOutcome::Failed(error.to_string()),
    };

    let status = response.status();
    if status.is_success() {
        DeliveryOutcome::Sent
    } else if matches!(status.as_u16(), 404 | 410) {
        DeliveryOutcome::Expired
    } else {
        let body = read_error_body(response).await;
        let reason = if body.is_empty() {
            format!("push service returned HTTP {}", status.as_u16())
        } else {
            format!("push service returned HTTP {}: {body}", status.as_u16())
        };
        DeliveryOutcome::Failed(reason)
    }
}

async fn read_error_body(mut response: reqwest::Response) -> String {
    let mut bytes = Vec::new();
    while bytes.len() < MAX_ERROR_BODY_BYTES {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                let remaining = MAX_ERROR_BODY_BYTES - bytes.len();
                bytes.extend_from_slice(&chunk[..chunk.len().min(remaining)]);
            }
            Ok(None) | Err(_) => break,
        }
    }
    String::from_utf8_lossy(&bytes)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn endpoint_host(endpoint: &str) -> String {
    Url::parse(endpoint)
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
        .unwrap_or_else(|| "unknown".to_owned())
}

fn validate_endpoint(input: &str) -> AppResult<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_ENDPOINT_CHARS {
        return Err(AppError::validation(
            "Enter a valid push subscription endpoint.",
        ));
    }
    let url = Url::parse(trimmed)
        .map_err(|_| AppError::validation("Enter a valid push subscription endpoint."))?;
    let scheme_ok = url.scheme() == "https"
        || (cfg!(test)
            && url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost")));
    if !scheme_ok
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err(AppError::validation(
            "Push subscription endpoints must use HTTPS.",
        ));
    }
    Ok(trimmed.to_owned())
}

fn endpoint_audience(endpoint: &str) -> AppResult<String> {
    let url = Url::parse(endpoint)
        .map_err(|_| AppError::Internal("stored push endpoint is not a valid URL".to_owned()))?;
    Ok(url.origin().ascii_serialization())
}

fn build_vapid_authorization(
    vapid: &VapidKeys,
    vapid_subject: &str,
    audience: &str,
    now_secs: i64,
) -> AppResult<String> {
    let rng = SystemRandom::new();
    let pkcs8 = URL_SAFE_NO_PAD
        .decode(&vapid.private_key)
        .map_err(|_| AppError::Internal("stored VAPID private key is invalid".to_owned()))?;
    let pair =
        EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_FIXED_SIGNING, &pkcs8, &rng).map_err(|_| {
            AppError::Internal("stored VAPID private key could not be loaded".to_owned())
        })?;

    let header = URL_SAFE_NO_PAD.encode(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = serde_json::json!({
        "aud": audience,
        "exp": now_secs.saturating_add(VAPID_EXPIRATION_SECS),
        "sub": vapid_subject,
    });
    let claims_encoded =
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).map_err(|error| {
            AppError::Internal(format!("failed to encode VAPID claims: {error}"))
        })?);
    let signing_input = format!("{header}.{claims_encoded}");
    let signature = pair
        .sign(&rng, signing_input.as_bytes())
        .map_err(|_| AppError::Internal("failed to sign VAPID JWT".to_owned()))?;
    let sig_encoded = URL_SAFE_NO_PAD.encode(signature.as_ref());
    Ok(format!(
        "vapid t={signing_input}.{sig_encoded}, k={}",
        vapid.public_key
    ))
}

struct ByteLen(usize);

impl KeyType for ByteLen {
    fn len(&self) -> usize {
        self.0
    }
}

fn encrypt_aes128gcm(ua_public: &[u8], auth_secret: &[u8], plaintext: &[u8]) -> AppResult<Vec<u8>> {
    if ua_public.len() != 65 || ua_public[0] != 0x04 || auth_secret.len() != 16 {
        return Err(AppError::Internal(
            "invalid push subscription key lengths".to_owned(),
        ));
    }
    let rng = SystemRandom::new();
    let as_private = EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng)
        .map_err(|_| AppError::Internal("failed to generate ephemeral push key".to_owned()))?;
    let as_public = as_private.compute_public_key().map_err(|_| {
        AppError::Internal("failed to compute ephemeral push public key".to_owned())
    })?;
    let mut salt = [0_u8; 16];
    rng.fill(&mut salt)
        .map_err(|_| AppError::Internal("failed to generate push encryption salt".to_owned()))?;

    let peer = UnparsedPublicKey::new(&agreement::ECDH_P256, ua_public);
    agree_ephemeral(as_private, &peer, |shared_secret| {
        encrypt_with_shared_secret(
            shared_secret,
            ua_public,
            as_public.as_ref(),
            auth_secret,
            &salt,
            plaintext,
        )
    })
    .map_err(|_| AppError::Internal("ECDH key agreement failed for push payload".to_owned()))?
}

fn encrypt_with_shared_secret(
    ecdh_secret: &[u8],
    ua_public: &[u8],
    as_public: &[u8],
    auth_secret: &[u8],
    salt: &[u8; 16],
    plaintext: &[u8],
) -> AppResult<Vec<u8>> {
    // RFC 8291 Section 3.3: derive IKM from ECDH secret and auth secret.
    let prk_key = hkdf::Salt::new(HKDF_SHA256, auth_secret).extract(ecdh_secret);
    let key_info = [b"WebPush: info\0".as_slice(), ua_public, as_public];
    let mut ikm = [0_u8; 32];
    prk_key
        .expand(&key_info, ByteLen(ikm.len()))
        .and_then(|okm| okm.fill(&mut ikm))
        .map_err(|_| AppError::Internal("HKDF IKM derivation failed".to_owned()))?;

    // RFC 8188 Section 2.2-2.3: derive CEK and nonce from IKM and salt.
    let prk = hkdf::Salt::new(HKDF_SHA256, salt).extract(&ikm);
    let mut cek = [0_u8; 16];
    prk.expand(&[b"Content-Encoding: aes128gcm\0"], ByteLen(cek.len()))
        .and_then(|okm| okm.fill(&mut cek))
        .map_err(|_| AppError::Internal("HKDF CEK derivation failed".to_owned()))?;
    let mut nonce = [0_u8; 12];
    prk.expand(&[b"Content-Encoding: nonce\0"], ByteLen(nonce.len()))
        .and_then(|okm| okm.fill(&mut nonce))
        .map_err(|_| AppError::Internal("HKDF nonce derivation failed".to_owned()))?;

    let mut ciphertext = Vec::with_capacity(plaintext.len() + 1 + AES_128_GCM.tag_len());
    ciphertext.extend_from_slice(plaintext);
    // Final record delimiter byte required by RFC 8188.
    ciphertext.push(0x02);
    let key = LessSafeKey::new(
        UnboundKey::new(&AES_128_GCM, &cek)
            .map_err(|_| AppError::Internal("failed to initialize AES-128-GCM key".to_owned()))?,
    );
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(nonce),
        Aad::empty(),
        &mut ciphertext,
    )
    .map_err(|_| AppError::Internal("AES-128-GCM encryption failed".to_owned()))?;

    let mut output = Vec::with_capacity(16 + 4 + 1 + as_public.len() + ciphertext.len());
    output.extend_from_slice(salt);
    output.extend_from_slice(&AES128GCM_RECORD_SIZE.to_be_bytes());
    output.push(u8::try_from(as_public.len()).unwrap_or(65));
    output.extend_from_slice(as_public);
    output.extend_from_slice(&ciphertext);
    Ok(output)
}

fn decode_base64url(value: &str) -> AppResult<Vec<u8>> {
    let trimmed = value.trim();
    URL_SAFE_NO_PAD
        .decode(trimmed)
        .or_else(|_| URL_SAFE.decode(trimmed))
        .map_err(|_| AppError::validation("Invalid base64url push subscription key."))
}

pub fn format_summary_for_push(markdown: &str) -> String {
    let mut lines = Vec::new();
    let mut blank_run = 0_usize;
    for raw_line in markdown.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            if !lines.is_empty() && blank_run == 0 {
                lines.push(String::new());
            }
            blank_run += 1;
            continue;
        }
        blank_run = 0;
        let line = if let Some(rest) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
        {
            format!("• {}", rest.trim())
        } else {
            trimmed.to_owned()
        };
        let cleaned = line.replace("**", "").replace('`', "");
        lines.push(cleaned);
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    lines.join("\n")
}

fn truncate_utf8_with_ellipsis(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_owned();
    }
    let ellipsis = "…";
    let budget = max_bytes.saturating_sub(ellipsis.len());
    let mut end = 0;
    for (index, ch) in input.char_indices() {
        let next = index + ch.len_utf8();
        if next > budget {
            break;
        }
        end = next;
    }
    format!("{}{ellipsis}", input[..end].trim_end())
}

#[cfg(test)]
mod tests {
    use ring::signature::{ECDSA_P256_SHA256_FIXED, UnparsedPublicKey as VerifyKey};

    use super::*;

    #[test]
    fn vapid_jwt_signs_and_verifies_with_generated_p256_key() {
        let keys = generate_vapid_keys().unwrap();
        let pub_bytes = URL_SAFE_NO_PAD.decode(&keys.public_key).unwrap();
        assert_eq!(pub_bytes.len(), 65);
        assert_eq!(pub_bytes[0], 0x04);

        let subject = "mailto:ops@example.com";
        let header =
            build_vapid_authorization(&keys, subject, "https://web.push.apple.com", 1_700_000_000)
                .unwrap();
        let rest = header.strip_prefix("vapid t=").unwrap();
        let (jwt, key_part) = rest.split_once(", k=").unwrap();
        assert_eq!(key_part, keys.public_key);

        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        let signing_input = format!("{}.{}", parts[0], parts[1]);
        let signature = URL_SAFE_NO_PAD.decode(parts[2]).unwrap();
        assert_eq!(signature.len(), 64);

        let claims: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(parts[1]).unwrap()).unwrap();
        assert_eq!(claims["aud"], "https://web.push.apple.com");
        assert_eq!(claims["exp"], 1_700_000_000 + VAPID_EXPIRATION_SECS);
        assert_eq!(claims["sub"], subject);

        VerifyKey::new(&ECDSA_P256_SHA256_FIXED, &pub_bytes)
            .verify(signing_input.as_bytes(), &signature)
            .expect("VAPID ES256 signature must verify");
    }

    #[test]
    fn aes128gcm_payload_roundtrips_with_subscriber_keypair() {
        let rng = SystemRandom::new();
        let ua_private = EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).unwrap();
        let ua_public = ua_private.compute_public_key().unwrap();
        let mut auth_secret = [0_u8; 16];
        rng.fill(&mut auth_secret).unwrap();

        let payload = serde_json::to_vec(&NotificationPayload::for_article_summary(
            "01TEST",
            "Understanding Web Push",
            "Core takeaway.\n\n- **First** point with `code`\n- Second point",
        ))
        .unwrap();

        let encrypted = encrypt_aes128gcm(ua_public.as_ref(), &auth_secret, &payload).unwrap();
        assert!(encrypted.len() < 4096);

        // Parse RFC 8188 header: 16B salt + 4B rs + 1B keylen + 65B AS public key.
        let salt = &encrypted[0..16];
        let rs = u32::from_be_bytes(encrypted[16..20].try_into().unwrap());
        assert_eq!(rs, AES128GCM_RECORD_SIZE);
        let key_len = usize::from(encrypted[20]);
        assert_eq!(key_len, 65);
        let as_public = &encrypted[21..21 + key_len];
        let mut ciphertext = encrypted[21 + key_len..].to_vec();

        let peer = UnparsedPublicKey::new(&agreement::ECDH_P256, as_public);
        let decrypted = agree_ephemeral(ua_private, &peer, |shared| {
            let prk_key = hkdf::Salt::new(HKDF_SHA256, &auth_secret).extract(shared);
            let mut ikm = [0_u8; 32];
            prk_key
                .expand(
                    &[b"WebPush: info\0", ua_public.as_ref(), as_public],
                    ByteLen(32),
                )
                .unwrap()
                .fill(&mut ikm)
                .unwrap();
            let prk = hkdf::Salt::new(HKDF_SHA256, salt).extract(&ikm);
            let mut cek = [0_u8; 16];
            prk.expand(&[b"Content-Encoding: aes128gcm\0"], ByteLen(16))
                .unwrap()
                .fill(&mut cek)
                .unwrap();
            let mut nonce = [0_u8; 12];
            prk.expand(&[b"Content-Encoding: nonce\0"], ByteLen(12))
                .unwrap()
                .fill(&mut nonce)
                .unwrap();
            let key = LessSafeKey::new(UnboundKey::new(&AES_128_GCM, &cek).unwrap());
            let plain = key
                .open_in_place(
                    Nonce::assume_unique_for_key(nonce),
                    Aad::empty(),
                    &mut ciphertext,
                )
                .unwrap();
            plain.to_vec()
        })
        .unwrap();

        assert_eq!(decrypted.last(), Some(&0x02));
        assert_eq!(&decrypted[..decrypted.len() - 1], payload.as_slice());
    }

    #[test]
    fn formats_markdown_summary_cleanly_and_respects_apns_byte_budget() {
        let formatted =
            format_summary_for_push("Intro **point**.\n\n\n- **Key** with `code`\n* Second item");
        assert_eq!(formatted, "Intro point.\n\n• Key with code\n• Second item");

        let huge_chinese = "文章总结".repeat(500);
        let payload = NotificationPayload::for_article_summary("01UID", "Title", &huge_chinese);
        assert!(payload.body.len() <= MAX_BODY_BYTES);
        assert!(payload.body.ends_with('…'));
        assert!(serde_json::to_vec(&payload).unwrap().len() < 3500);
    }

    #[tokio::test]
    async fn deliver_one_includes_push_service_error_body_on_forbidden() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let app = axum::Router::new().fallback(|| async {
                (
                    axum::http::StatusCode::FORBIDDEN,
                    r#"{"reason":"BadJwtToken"}"#,
                )
            });
            let _ = axum::serve(listener, app).await;
        });

        let vapid = generate_vapid_keys().unwrap();
        let rng = SystemRandom::new();
        let ua_private = EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).unwrap();
        let ua_public = ua_private.compute_public_key().unwrap();
        let mut auth_secret = [0_u8; 16];
        rng.fill(&mut auth_secret).unwrap();

        let subscription = PushSubscriptionRow {
            id: 1,
            endpoint: format!("http://{addr}/push/test"),
            p256dh: URL_SAFE_NO_PAD.encode(ua_public.as_ref()),
            auth: URL_SAFE_NO_PAD.encode(auth_secret),
        };
        let client = reqwest::Client::new();
        let outcome = deliver_one(
            &client,
            &vapid,
            crate::config::DEFAULT_VAPID_SUBJECT,
            &subscription,
            b"{}",
            1_700_000_000,
        )
        .await;
        server.abort();

        match outcome {
            DeliveryOutcome::Failed(reason) => {
                assert!(reason.contains("HTTP 403"), "unexpected reason: {reason}");
                assert!(
                    reason.contains("BadJwtToken"),
                    "error body missing from reason: {reason}"
                );
            }
            _ => panic!("expected Failed outcome for HTTP 403"),
        }
    }
}
