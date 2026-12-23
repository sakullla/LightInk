//! 应用内语言状态与 Rust 侧双语文案（R2 / R11）。
//!
//! 前端在启动与语言切换时调用 `set_app_locale` 同步当前界面语言到 Rust：
//! - 桌面端立即刷新系统托盘菜单与悬停提示的中英文案（`conceal::refresh_tray_locale`）；
//! - Rust 各模块面向用户的错误消息经 `pick(zh, en)` / `is_chinese()` 动态匹配当前语言。
//!
//! 单元测试经 `with_test_locale` 使用线程局部覆盖，避免并行测试间竞争全局原子态。

use std::sync::atomic::{AtomicU8, Ordering};

const LOCALE_UNSET: u8 = 0;
const LOCALE_ZH_CN: u8 = 1;
const LOCALE_EN: u8 = 2;

static APP_LOCALE: AtomicU8 = AtomicU8::new(LOCALE_UNSET);

#[cfg(test)]
std::thread_local! {
    static TEST_LOCALE_OVERRIDE: std::cell::Cell<Option<AppLocale>> = const { std::cell::Cell::new(None) };
}

/// 应用支持的语言枚举（与前端 `LocaleId` 一致）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppLocale {
    ZhCn,
    En,
}

/// 将前端或系统 locale 标签归一为 `AppLocale`（`zh*` 为中文，其余为英文）。
pub fn parse_locale(tag: &str) -> AppLocale {
    if locale_tag_is_chinese(tag) {
        AppLocale::ZhCn
    } else {
        AppLocale::En
    }
}

pub fn locale_tag_is_chinese(tag: &str) -> bool {
    tag.trim().to_ascii_lowercase().starts_with("zh")
}

/// 写入全局应用语言。
pub fn set_locale(tag: &str) -> AppLocale {
    let parsed = parse_locale(tag);
    let raw = match parsed {
        AppLocale::ZhCn => LOCALE_ZH_CN,
        AppLocale::En => LOCALE_EN,
    };
    APP_LOCALE.store(raw, Ordering::Relaxed);
    parsed
}

/// 当前有效语言是否为中文。
///
/// - 单元测试中优先读取线程局部覆盖；未覆盖且全局未设置时固定返回 `true`
///   以保证既有中文错误断言在不同系统语言环境下确定性通过。
/// - 运行期若前端尚未调用 `set_app_locale`，则回退系统 UI 语言。
pub fn is_chinese() -> bool {
    #[cfg(test)]
    if let Some(override_locale) = TEST_LOCALE_OVERRIDE.with(|cell| cell.get()) {
        return override_locale == AppLocale::ZhCn;
    }

    match APP_LOCALE.load(Ordering::Relaxed) {
        LOCALE_ZH_CN => true,
        LOCALE_EN => false,
        _ => {
            if cfg!(test) {
                true
            } else {
                system_locale_is_chinese()
            }
        }
    }
}

/// 按当前语言返回中文或英文静态文案。
#[inline]
pub fn pick<'a>(zh: &'a str, en: &'a str) -> &'a str {
    if is_chinese() {
        zh
    } else {
        en
    }
}

#[cfg(windows)]
fn system_locale_tag() -> String {
    // 返回值含结尾 NUL 的字符数；失败（缓冲不足等）返回 0 或负数。
    const LOCALE_NAME_MAX_LENGTH: usize = 85;
    let mut buffer = [0u16; LOCALE_NAME_MAX_LENGTH];
    let written = unsafe { windows::Win32::Globalization::GetUserDefaultLocaleName(&mut buffer) };
    if written <= 0 {
        return String::new();
    }
    let end = (written as usize).min(buffer.len());
    String::from_utf16_lossy(&buffer[..end])
        .trim_end_matches('\0')
        .to_string()
}

#[cfg(target_os = "macos")]
fn system_locale_tag() -> String {
    objc2_foundation::NSLocale::currentLocale()
        .languageCode()
        .to_string()
}

#[cfg(any(
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
))]
fn system_locale_tag() -> String {
    std::env::var("LC_ALL")
        .or_else(|_| std::env::var("LANG"))
        .unwrap_or_default()
}

#[cfg(not(any(
    windows,
    target_os = "macos",
    target_os = "linux",
    target_os = "dragonfly",
    target_os = "freebsd",
    target_os = "netbsd",
    target_os = "openbsd"
)))]
fn system_locale_tag() -> String {
    std::env::var("LANG").unwrap_or_default()
}

pub fn system_locale_is_chinese() -> bool {
    locale_tag_is_chinese(&system_locale_tag())
}

/// 在当前测试线程内临时覆盖语言，确保并行单测互不干扰。
#[cfg(test)]
pub fn with_test_locale<R>(locale: AppLocale, f: impl FnOnce() -> R) -> R {
    struct Reset(Option<AppLocale>);
    impl Drop for Reset {
        fn drop(&mut self) {
            TEST_LOCALE_OVERRIDE.with(|cell| cell.set(self.0));
        }
    }

    let previous = TEST_LOCALE_OVERRIDE.with(|cell| cell.replace(Some(locale)));
    let _reset = Reset(previous);
    f()
}

/// 前端切换或初始化语言时同步到 Rust，并在桌面端立即刷新托盘菜单文案。
#[tauri::command]
pub fn set_app_locale(app: tauri::AppHandle, locale: String) -> Result<(), String> {
    let _ = set_locale(&locale);
    #[cfg(desktop)]
    crate::conceal::refresh_tray_locale(&app);
    #[cfg(not(desktop))]
    let _ = app;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_chinese_and_english_locale_tags() {
        assert_eq!(parse_locale("zh-CN"), AppLocale::ZhCn);
        assert_eq!(parse_locale("zh_TW"), AppLocale::ZhCn);
        assert_eq!(parse_locale("ZH"), AppLocale::ZhCn);
        assert_eq!(parse_locale("en"), AppLocale::En);
        assert_eq!(parse_locale("en-US"), AppLocale::En);
        assert_eq!(parse_locale(""), AppLocale::En);
    }

    #[test]
    fn thread_local_override_switches_pick_without_leaking() {
        assert_eq!(
            with_test_locale(AppLocale::ZhCn, || pick("中文", "English")),
            "中文"
        );
        assert_eq!(
            with_test_locale(AppLocale::En, || pick("中文", "English")),
            "English"
        );
    }
}
