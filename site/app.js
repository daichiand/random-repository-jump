// 画面の動き。GitHub APIは呼ばず、同じサイトに置いた pool.json だけを読む。
import {
  normalizePool,
  Picker,
  githubUrl,
  isValidFullName,
  formatDate,
  normalizeSiteUrl,
  siteLabel,
  relativeTime,
  languageColor,
  avatarUrl,
} from "./picker.js";

const $ = (id) => document.getElementById(id);
const els = {
  card: $("card"),
  empty: $("empty"),
  emptyText: $("empty-text"),
  avatar: $("card-avatar"),
  initial: $("card-initial"),
  langDot: $("lang-dot"),
  owner: $("card-owner"),
  name: $("card-name"),
  desc: $("card-desc"),
  meta: $("card-meta"),
  note: $("card-note"),
  site: $("card-site"),
  siteUrl: $("card-site-url"),
  siteTitle: $("card-site-title"),
  modeSite: $("mode-site"),
  openRepo: $("open-repo"),
  error: $("error"),
  retry: $("retry"),
  cardActions: $("card-actions"),
  open: $("open"),
  next: $("next"),
  share: $("share"),
  jump: $("jump"),
  jumpLabel: $("jump-label"),
  toast: $("toast"),
  updated: $("updated"),
};

const ANIMATION_MS = 250; // 押してからカードが出るまで0.3秒以内に収める
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const pickers = { repo: null, site: null };
let mode = "repo"; // "repo": リポジトリへ飛ぶ / "site": 公開サイトへ飛ぶ
let counts = { repos: 0, sites: 0, date: null };
let current = null; // 表示中の項目
let busy = false;
let toastTimer = null;

function setLoading() {
  els.error.hidden = true;
  els.empty.hidden = false;
  document.body.classList.add("loading");
  els.jump.hidden = false;
  els.jump.disabled = true;
  els.jumpLabel.textContent = "準備中…";
}

function setReady() {
  document.body.classList.remove("loading");
  els.jump.disabled = false;
  els.jumpLabel.textContent = "ランダムに飛ぶ";
}

function setError() {
  els.jump.hidden = true;
  els.empty.hidden = true;
  document.body.classList.remove("loading");
  els.error.hidden = false;
  els.retry.focus();
}

function showToast(text) {
  els.toast.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.textContent = ""), 3000);
}

function setMeta(field, value, title = null) {
  const row = els.meta.querySelector(`[data-field="${field}"]`);
  row.hidden = value == null || value === "";
  row.querySelector("[data-value]").textContent = value == null ? "" : String(value);
  if (title) row.title = title;
  else row.removeAttribute("title");
}

/** 所有者のアイコン。読み込めるまでは頭文字を出しておく。 */
function setAvatar(owner) {
  els.initial.textContent = owner.slice(0, 1).toUpperCase();
  els.avatar.hidden = true;
  els.avatar.removeAttribute("src");
  const url = avatarUrl(owner);
  if (!url) return;
  els.avatar.onload = () => {
    if (els.avatar.getAttribute("src") === url) els.avatar.hidden = false;
  };
  els.avatar.onerror = () => {
    els.avatar.hidden = true;
  };
  els.avatar.src = url;
}

const EMPTY_TEXT = {
  repo: "ボタンを押すと、リポジトリを1つランダムに選びます",
  site: "ボタンを押すと、リポジトリから公開されているサイトを1つランダムに選びます",
};

const NOTES = {
  nameOnly: "共有されたリポジトリです。今日の候補一覧にないため、名前だけを表示しています。",
  siteNameOnly: "共有された公開サイトは今日の候補一覧にないため、リポジトリの名前だけを表示しています。",
  site: "外部のサイトに移動します。開けることは毎日確かめていますが、中身は確認していません。",
};

/** カードに1件を出す。文字はすべて textContent で入れ、HTMLとしては解釈しない。 */
function render(repo, { nameOnly = false, note = null } = {}) {
  const url = githubUrl(repo.full_name);
  if (!url) return;
  // 公開サイトとして出すのは、一覧に入っていて形の正しいURLを持つものだけ
  const siteUrl = repo.site_url && normalizeSiteUrl(repo.site_url) === repo.site_url ? repo.site_url : null;
  current = { ...repo, kind: siteUrl ? "site" : "repo" };
  const [owner, name] = repo.full_name.split("/");
  els.owner.textContent = owner;
  els.name.textContent = name;
  els.desc.textContent = repo.description || "";
  els.desc.hidden = !repo.description;
  setAvatar(owner);
  setMeta("language", repo.language);
  const color = languageColor(repo.language);
  els.langDot.style.backgroundColor = color || "";
  els.langDot.classList.toggle("lang-dot-unknown", !color);
  setMeta("stars", repo.stars == null ? null : repo.stars.toLocaleString("ja-JP"));
  setMeta("pushed", relativeTime(repo.pushed_at), formatDate(repo.pushed_at));
  setMeta("license", repo.license);
  const noteText = note || (nameOnly ? NOTES.nameOnly : siteUrl ? NOTES.site : "");
  els.note.hidden = !noteText;
  els.note.textContent = noteText;

  els.site.hidden = !siteUrl;
  els.openRepo.hidden = !siteUrl;
  if (siteUrl) {
    const label = siteLabel(siteUrl);
    els.siteUrl.textContent = label;
    els.siteTitle.textContent = repo.site_title || "";
    els.siteTitle.hidden = !repo.site_title;
    els.open.href = siteUrl;
    els.open.textContent = "サイトを開く";
    els.open.setAttribute("aria-label", `${label} を開く（外部サイト・新しいタブ）`);
    els.openRepo.href = url;
    els.openRepo.setAttribute("aria-label", `${repo.full_name} をGitHubで見る（新しいタブ）`);
  } else {
    els.open.href = url;
    els.open.textContent = "GitHubで開く";
    els.open.setAttribute("aria-label", `${repo.full_name} をGitHubで開く（新しいタブ）`);
    els.openRepo.removeAttribute("href");
  }

  const jumpHadFocus = document.activeElement === els.jump;
  els.empty.hidden = true;
  els.card.hidden = false;
  els.cardActions.hidden = false;
  els.jump.hidden = true;
  // 押したボタンが消えるので、読み上げとキーボード操作のためにカードへ移す
  if (jumpHadFocus) els.card.focus({ preventScroll: true });
  els.card.classList.remove("leaving");
  els.card.classList.remove("pop");
  void els.card.offsetWidth; // アニメーションをやり直す
  if (!reduceMotion) els.card.classList.add("pop");
}

function pickAndShow() {
  const picker = pickers[mode];
  if (!picker || busy) return;
  const repo = picker.next();
  if (!repo) return;
  busy = true;
  const wait = reduceMotion ? 0 : ANIMATION_MS;
  document.body.classList.add("rolling");
  if (!els.card.hidden && !reduceMotion) els.card.classList.add("leaving");
  setTimeout(() => {
    document.body.classList.remove("rolling");
    render(repo);
    busy = false;
  }, wait);
}

function shareUrl(item) {
  const u = new URL(window.location.href);
  u.hash = "";
  // 名前は英数字・ハイフン・ドット・下線と "/" だけなので、"/" をそのまま残して読みやすくする。
  // 公開サイトは ?s= で共有する。リンクにはサイトのURLを入れず、開いた側で今日の一覧から探す。
  u.search = `?${item.kind === "site" ? "s" : "r"}=${item.full_name}`;
  return u.toString();
}

async function share() {
  if (!current) return;
  const url = shareUrl(current);
  const title = `${current.full_name} | ランダムリポジトリジャンプ`;
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return; // 利用者が閉じた
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast("リンクをコピーしました");
  } catch {
    window.prompt("このリンクをコピーしてください", url);
  }
}

function nameOnlyRepo(fullName) {
  return { full_name: fullName, description: "", language: null, stars: null, pushed_at: null, license: null };
}

/** ?r=owner/repo（リポジトリ）や ?s=owner/repo（公開サイト）で来たときは、その項目を最初に出す。 */
function showSharedFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const s = params.get("s");
  const r = params.get("r");
  const value = s ?? r;
  if (value == null) return false;
  if (!isValidFullName(value)) {
    showToast("共有リンクの形式が正しくないため、無視しました");
    return false;
  }
  if (s != null) {
    const found = pickers.site && pickers.site.find(value);
    if (found) {
      setMode("site", { reset: false });
      pickers.site.remember(found.full_name);
      render(found);
    } else {
      setMode("repo", { reset: false });
      render(nameOnlyRepo(value), { note: NOTES.siteNameOnly });
    }
    return true;
  }
  setMode("repo", { reset: false });
  const found = pickers.repo.find(value);
  if (found) {
    pickers.repo.remember(found.full_name);
    render(found);
  } else {
    render(nameOnlyRepo(value), { nameOnly: true });
  }
  return true;
}

function updateCounts() {
  if (!counts.date) {
    els.updated.textContent = "";
    return;
  }
  const n = (x) => x.toLocaleString("ja-JP");
  els.updated.textContent = `候補の一覧: ${counts.date}更新（リポジトリ ${n(counts.repos)}件・公開サイト ${n(counts.sites)}件）`;
}

/** 飛ぶ先を切り替える。表示中のカードは閉じて、ボタンからやり直す。 */
function setMode(next, { reset = true } = {}) {
  if (next === "site" && !pickers.site) next = "repo";
  mode = next;
  const radio = document.querySelector(`input[name="mode"][value="${next}"]`);
  if (radio) radio.checked = true;
  els.emptyText.textContent = EMPTY_TEXT[next];
  if (reset) {
    current = null;
    els.card.hidden = true;
    els.cardActions.hidden = true;
    els.empty.hidden = false;
    els.jump.hidden = false;
  }
}

async function load() {
  setLoading();
  try {
    const res = await fetch("pool.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const pool = normalizePool(await res.json());
    if (pool.repos.length === 0) throw new Error("候補が0件です");
    pickers.repo = new Picker(pool.repos);
    pickers.site = pool.sites.length > 0 ? new Picker(pool.sites) : null;
    // 公開サイトの一覧がまだない（古い pool.json）ときは選べないようにする
    els.modeSite.disabled = !pickers.site;
    els.modeSite.closest("label").title = pickers.site ? "" : "公開サイトの一覧は準備中です";
    counts = { repos: pool.repos.length, sites: pool.sites.length, date: formatDate(pool.generatedAt) };
    updateCounts();
    if (mode === "site" && !pickers.site) setMode("repo");
    setReady();
    showSharedFromUrl();
  } catch (e) {
    console.error(e);
    setError();
  }
}

els.jump.addEventListener("click", pickAndShow);
els.next.addEventListener("click", pickAndShow);
els.share.addEventListener("click", share);
els.retry.addEventListener("click", load);
document.querySelectorAll('input[name="mode"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    if (radio.checked) setMode(radio.value);
  });
});

// スペースキーで次へ。ボタンやリンクにフォーカスがあるときは、その要素の操作を優先する。
document.addEventListener("keydown", (e) => {
  if (e.key !== " " || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t instanceof Element && t.closest("button, a, input, textarea, select, [contenteditable]")) return;
  e.preventDefault();
  pickAndShow();
});

load();
