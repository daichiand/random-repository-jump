// 品質と安全のフィルタ。収集の2段階（一覧の時点、詳細を取った後）で使う。

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** banned-words.json と blocklist.json の中身から判定関数を作る。 */
export function createFilter({ bannedWords = {}, blocklist = {} } = {}) {
  const words = (bannedWords.words || []).map((w) => w.trim()).filter(Boolean);
  const substrings = (bannedWords.substrings || []).map((w) => w.trim().toLowerCase()).filter(Boolean);
  // 英語の語は前後が英数字でないときだけ一致させる（"sussex" や "crackers" を誤って外さないため）。
  // 語の中の区切りは空白・ハイフン・下線・区切りなしのどれでも一致させる（"token_grabber" や "TokenGrabber" も拾う）。
  const wordRe = words.length
    ? new RegExp(
        `(^|[^a-z0-9])(${words
          .map((w) => escapeRegExp(w.toLowerCase()).replace(/[ _-]/g, "[\\s_-]*"))
          .join("|")})(?=$|[^a-z0-9])`,
        "i",
      )
    : null;
  const blocked = new Set((blocklist.repos || []).map((r) => String(r).toLowerCase()));

  function hasBannedWord(text) {
    if (!text) return false;
    const lower = String(text).toLowerCase();
    if (wordRe && wordRe.test(lower)) return true;
    return substrings.some((s) => lower.includes(s));
  }

  function isBlocked(fullName) {
    return blocked.has(String(fullName).toLowerCase());
  }

  /** 一覧APIの返り値（説明文・フォーク有無まで）で判定する。 */
  function passesListStage(repo) {
    if (!repo || repo.private || repo.fork) return false;
    const desc = typeof repo.description === "string" ? repo.description.trim() : "";
    if (!desc) return false;
    if (isBlocked(repo.full_name)) return false;
    if (hasBannedWord(repo.full_name) || hasBannedWord(desc)) return false;
    return true;
  }

  /** 詳細を取った後の判定。アーカイブ済み・無効化・非公開・フォークを外す。 */
  function passesDetailStage(d) {
    if (!d || d.isPrivate || d.isFork || d.isArchived || d.isDisabled || d.isLocked) return false;
    const desc = typeof d.description === "string" ? d.description.trim() : "";
    if (!desc) return false;
    if (isBlocked(d.full_name)) return false;
    if (hasBannedWord(d.full_name) || hasBannedWord(desc)) return false;
    return true;
  }

  return { hasBannedWord, isBlocked, passesListStage, passesDetailStage };
}
