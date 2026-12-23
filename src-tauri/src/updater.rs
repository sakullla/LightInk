//! 应用内更新平台判定与 GitHub Release HTTPS 兜底检查（R1 / ADR-1）。
//!
//! 职责边界：
//! - `updater_platform_info`：按编译目标与运行环境判定是否支持应用内原地更新。
//!   Windows（NSIS/MSI）与 Linux AppImage（`APPIMAGE` 环境变量存在）返回 `true`；
//!   macOS（当前 ad-hoc 自签名未公证）、Linux 非 AppImage（如 `.deb`）与移动端返回 `false`，
//!   由前端平滑降级为「前往下载页」。
//! - `check_github_release_update`：全平台可用的只读 HTTPS 兜底检查（走 Rust `reqwest` 与
//!   `rustls`，不放宽前端 CSP）。仅允许访问 `https://api.github.com`，限制 10 秒超时与
//!   1 MiB 响应体上限，并在 Rust 侧完成 SemVer 比较与 Release URL 白名单校验。

use std::cmp::Ordering;
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};

use crate::locale::pick;

pub const GITHUB_RELEASE_PAGE_URL: &str = "https://github.com/sakullla/LightInk/releases/latest";
const GITHUB_API_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/sakullla/LightInk/releases/latest";
const ALLOWED_GITHUB_API_HOST: &str = "api.github.com";
const ALLOWED_RELEASE_URL_PREFIX: &str = "https://github.com/sakullla/LightInk/releases/";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterPlatformInfo {
    pub platform: String,
    pub in_app_install_supported: bool,
    pub release_page_url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseCheckInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub notes: String,
    pub release_url: String,
    pub published_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubLatestReleasePayload {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    prerelease: Vec<String>,
}

impl SemVer {
    fn parse(raw: &str) -> Option<Self> {
        let trimmed = raw.trim();
        let stripped = trimmed
            .strip_prefix('v')
            .or_else(|| trimmed.strip_prefix('V'))
            .unwrap_or(trimmed);
        if stripped.is_empty() {
            return None;
        }
        // Strip optional build metadata (+...)
        let without_build = stripped.split('+').next().unwrap_or("");
        let (core, pre) = match without_build.split_once('-') {
            Some((c, p)) => {
                if p.is_empty() {
                    return None;
                }
                (c, Some(p))
            }
            None => (without_build, None),
        };
        let mut parts = core.split('.');
        let major = parts.next()?.parse::<u64>().ok()?;
        let minor = parts.next()?.parse::<u64>().ok()?;
        let patch = parts.next()?.parse::<u64>().ok()?;
        if parts.next().is_some() {
            return None;
        }
        let prerelease = match pre {
            Some(p) => {
                let ids: Vec<String> = p.split('.').map(str::to_string).collect();
                if ids.iter().any(|id| id.is_empty()) {
                    return None;
                }
                ids
            }
            None => Vec::new(),
        };
        Some(Self {
            major,
            minor,
            patch,
            prerelease,
        })
    }
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(
                || match (self.prerelease.is_empty(), other.prerelease.is_empty()) {
                    (true, true) => Ordering::Equal,
                    (true, false) => Ordering::Greater,
                    (false, true) => Ordering::Less,
                    (false, false) => {
                        for (left, right) in self.prerelease.iter().zip(other.prerelease.iter()) {
                            let ord = match (left.parse::<u64>(), right.parse::<u64>()) {
                                (Ok(a), Ok(b)) => a.cmp(&b),
                                (Ok(_), Err(_)) => Ordering::Less,
                                (Err(_), Ok(_)) => Ordering::Greater,
                                (Err(_), Err(_)) => left.cmp(right),
                            };
                            if ord != Ordering::Equal {
                                return ord;
                            }
                        }
                        self.prerelease.len().cmp(&other.prerelease.len())
                    }
                },
            )
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

/// 比较候选版本是否严格高于当前版本（标准 SemVer 2.0.0 规则）。
pub fn is_newer_version(current: &str, candidate: &str) -> Result<bool, String> {
    let current_ver = SemVer::parse(current).ok_or_else(|| {
        format!(
            "{}: {current}",
            pick("当前版本号格式无效", "Invalid current version format")
        )
    })?;
    let candidate_ver = SemVer::parse(candidate).ok_or_else(|| {
        format!(
            "{}: {candidate}",
            pick("远端版本号格式无效", "Invalid remote version format")
        )
    })?;
    Ok(candidate_ver > current_ver)
}

/// 去掉版本号前导 `v`/`V` 与首尾空白。
pub fn normalize_version_tag(raw: &str) -> String {
    let trimmed = raw.trim();
    trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed)
        .to_string()
}

/// 按平台与运行环境判定是否允许应用内原地更新。
pub fn platform_info_for(os: &str, has_appimage: bool) -> UpdaterPlatformInfo {
    let (platform, in_app_install_supported) = match os {
        "windows" => ("windows".to_string(), true),
        "linux" if has_appimage => ("linux-appimage".to_string(), true),
        "linux" => ("linux".to_string(), false),
        "macos" => ("macos".to_string(), false),
        "android" => ("android".to_string(), false),
        "ios" => ("ios".to_string(), false),
        other => (other.to_string(), false),
    };
    UpdaterPlatformInfo {
        platform,
        in_app_install_supported,
        release_page_url: GITHUB_RELEASE_PAGE_URL.to_string(),
    }
}

/// 校验 GitHub API 请求地址（仅放行 `https://api.github.com` 无凭据标准端口）。
fn validate_github_api_url(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some(ALLOWED_GITHUB_API_HOST)
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(url.port(), None | Some(443))
}

/// 校验 Release 网页地址白名单；越界或非法时回退官方 latest 发布页。
pub fn sanitize_release_url(raw: Option<&str>) -> String {
    let Some(raw) = raw else {
        return GITHUB_RELEASE_PAGE_URL.to_string();
    };
    if raw.chars().any(char::is_control) {
        return GITHUB_RELEASE_PAGE_URL.to_string();
    }
    let candidate = raw.trim();
    if candidate.is_empty() {
        return GITHUB_RELEASE_PAGE_URL.to_string();
    }
    let Ok(parsed) = reqwest::Url::parse(candidate) else {
        return GITHUB_RELEASE_PAGE_URL.to_string();
    };
    let canonical = parsed.as_str();
    if parsed.scheme() == "https"
        && parsed.host_str() == Some("github.com")
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && canonical.starts_with(ALLOWED_RELEASE_URL_PREFIX)
    {
        canonical.to_string()
    } else {
        GITHUB_RELEASE_PAGE_URL.to_string()
    }
}

/// 解析 GitHub `/releases/latest` JSON 并对比当前版本。
pub fn parse_github_release_payload(
    current_version: &str,
    payload: &str,
) -> Result<ReleaseCheckInfo, String> {
    let parsed: GithubLatestReleasePayload = serde_json::from_str(payload).map_err(|_| {
        pick(
            "更新信息解析失败，请稍后重试",
            "Failed to parse update metadata. Please try again later.",
        )
        .to_string()
    })?;
    let latest_version = normalize_version_tag(&parsed.tag_name);
    let current_norm = normalize_version_tag(current_version);
    let has_update = is_newer_version(&current_norm, &latest_version)?;
    Ok(ReleaseCheckInfo {
        current_version: current_norm,
        latest_version,
        has_update,
        notes: parsed.body.unwrap_or_default().trim().to_string(),
        release_url: sanitize_release_url(parsed.html_url.as_deref()),
        published_at: parsed.published_at.filter(|s| !s.trim().is_empty()),
    })
}

/// 返回当前平台的更新安装支持情况与官方 Release 页面地址。
#[tauri::command]
pub fn updater_platform_info() -> UpdaterPlatformInfo {
    let has_appimage =
        cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some_and(|v| !v.is_empty());
    platform_info_for(std::env::consts::OS, has_appimage)
}

/// 通过 GitHub Releases API 兜底检查最新版本（白名单 HTTPS、10s 超时、1 MiB 上限）。
#[tauri::command]
pub async fn check_github_release_update() -> Result<ReleaseCheckInfo, String> {
    let url = reqwest::Url::parse(GITHUB_API_LATEST_RELEASE_URL)
        .map_err(|_| pick("更新检查地址无效", "Invalid update check URL").to_string())?;
    if !validate_github_api_url(&url) {
        return Err(pick(
            "更新检查地址不在白名单内",
            "Update check URL is not allowed",
        )
        .to_string());
    }

    let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 3 {
            return attempt.error("too many redirects");
        }
        if validate_github_api_url(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("redirect host not allowed")
        }
    });

    let client = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .redirect(redirect_policy)
        .build()
        .map_err(|e| {
            format!(
                "{}: {e}",
                pick(
                    "无法创建更新检查客户端",
                    "Failed to create update check client"
                )
            )
        })?;

    let user_agent = format!("LightInk/{}", env!("CARGO_PKG_VERSION"));
    let response = client
        .get(url)
        .header(reqwest::header::USER_AGENT, user_agent)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                pick(
                    "检查更新超时，请检查网络连接后重试",
                    "Update check timed out. Check your network connection and try again.",
                )
                .to_string()
            } else {
                format!(
                    "{}: {e}",
                    pick(
                        "无法连接更新服务器",
                        "Could not connect to the update server"
                    )
                )
            }
        })?;

    let status = response.status();
    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::TOO_MANY_REQUESTS
    {
        return Err(pick(
            "更新服务暂时限流，请稍后再试或前往发布页查看",
            "Update service rate limit reached. Please try again later or open the releases page.",
        )
        .to_string());
    }
    if !status.is_success() {
        return Err(format!(
            "{} (HTTP {})",
            pick("更新服务器返回错误", "Update server returned an error"),
            status.as_u16()
        ));
    }

    if let Some(len) = response.content_length() {
        if len > MAX_RESPONSE_BYTES as u64 {
            return Err(pick(
                "更新响应体积超过安全上限",
                "Update response exceeded the safety size limit",
            )
            .to_string());
        }
    }

    let mut body_bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            format!(
                "{}: {e}",
                pick("读取更新响应失败", "Failed to read update response")
            )
        })?;
        if body_bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err(pick(
                "更新响应体积超过安全上限",
                "Update response exceeded the safety size limit",
            )
            .to_string());
        }
        body_bytes.extend_from_slice(&chunk);
    }

    let payload = String::from_utf8(body_bytes).map_err(|_| {
        pick(
            "更新响应不是有效的 UTF-8 文本",
            "Update response is not valid UTF-8",
        )
        .to_string()
    })?;

    parse_github_release_payload(env!("CARGO_PKG_VERSION"), &payload)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::locale::{with_test_locale, AppLocale};

    #[test]
    fn platform_info_gates_in_app_install_by_distribution() {
        let win = platform_info_for("windows", false);
        assert_eq!(win.platform, "windows");
        assert!(win.in_app_install_supported);
        assert_eq!(win.release_page_url, GITHUB_RELEASE_PAGE_URL);

        let appimage = platform_info_for("linux", true);
        assert_eq!(appimage.platform, "linux-appimage");
        assert!(appimage.in_app_install_supported);

        let deb = platform_info_for("linux", false);
        assert_eq!(deb.platform, "linux");
        assert!(!deb.in_app_install_supported);

        let mac = platform_info_for("macos", false);
        assert_eq!(mac.platform, "macos");
        assert!(!mac.in_app_install_supported);

        let android = platform_info_for("android", false);
        assert_eq!(android.platform, "android");
        assert!(!android.in_app_install_supported);
    }

    #[test]
    fn semver_comparison_handles_tags_and_prereleases() {
        assert_eq!(is_newer_version("0.3.11", "v0.3.12"), Ok(true));
        assert_eq!(is_newer_version("0.3.11", "0.4.0"), Ok(true));
        assert_eq!(is_newer_version("0.3.11", "1.0.0"), Ok(true));
        assert_eq!(is_newer_version("0.3.11", "v0.3.11"), Ok(false));
        assert_eq!(is_newer_version("0.3.11", "0.3.10"), Ok(false));
        assert_eq!(is_newer_version("0.3.12-beta.1", "0.3.12"), Ok(true));
        assert_eq!(is_newer_version("0.3.12", "0.3.12-beta.1"), Ok(false));
        assert_eq!(
            is_newer_version("0.3.12-beta.2", "0.3.12-beta.10"),
            Ok(true)
        );
        assert_eq!(
            is_newer_version("0.3.11+build1", "0.3.11+build2"),
            Ok(false)
        );
        assert!(is_newer_version("0.3.11", "not-a-version").is_err());
    }

    #[test]
    fn sanitize_release_url_enforces_repository_prefix() {
        assert_eq!(
            sanitize_release_url(Some(
                "https://github.com/sakullla/LightInk/releases/tag/v0.3.12"
            )),
            "https://github.com/sakullla/LightInk/releases/tag/v0.3.12"
        );
        for invalid in [
            None,
            Some(""),
            Some("http://github.com/sakullla/LightInk/releases/tag/v0.3.12"),
            Some("https://evil.example/sakullla/LightInk/releases/tag/v0.3.12"),
            Some("https://github.com/other/repo/releases/tag/v1.0.0"),
            Some("https://user@github.com/sakullla/LightInk/releases/tag/v0.3.12"),
            Some("https://github.com/sakullla/LightInk/releases/tag/v0.3.12\n"),
        ] {
            assert_eq!(sanitize_release_url(invalid), GITHUB_RELEASE_PAGE_URL);
        }
    }

    #[test]
    fn github_api_url_whitelist_rejects_other_hosts_and_http() {
        assert!(validate_github_api_url(
            &reqwest::Url::parse(GITHUB_API_LATEST_RELEASE_URL).unwrap()
        ));
        assert!(!validate_github_api_url(
            &reqwest::Url::parse("http://api.github.com/repos/sakullla/LightInk/releases/latest")
                .unwrap()
        ));
        assert!(!validate_github_api_url(
            &reqwest::Url::parse("https://evil.example/latest.json").unwrap()
        ));
        assert!(!validate_github_api_url(
            &reqwest::Url::parse("https://api.github.com:8443/latest").unwrap()
        ));
    }

    #[test]
    fn parses_release_payload_and_respects_locale_errors() {
        let json = r####"{
            "tag_name": "v0.4.0",
            "body": "### Highlights\n- In-app updater",
            "html_url": "https://github.com/sakullla/LightInk/releases/tag/v0.4.0",
            "published_at": "2026-12-23T12:00:00Z"
        }"####;
        let info = parse_github_release_payload("0.3.11", json).expect("valid payload");
        assert_eq!(info.current_version, "0.3.11");
        assert_eq!(info.latest_version, "0.4.0");
        assert!(info.has_update);
        assert!(info.notes.contains("In-app updater"));
        assert_eq!(
            info.release_url,
            "https://github.com/sakullla/LightInk/releases/tag/v0.4.0"
        );
        assert_eq!(info.published_at.as_deref(), Some("2026-12-23T12:00:00Z"));

        let zh_err = with_test_locale(AppLocale::ZhCn, || {
            parse_github_release_payload("0.3.11", "not json").unwrap_err()
        });
        assert!(zh_err.contains("解析失败"));

        let en_err = with_test_locale(AppLocale::En, || {
            parse_github_release_payload("0.3.11", "not json").unwrap_err()
        });
        assert!(en_err.contains("Failed to parse"));
        assert!(!en_err
            .chars()
            .any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c)));
    }
}
