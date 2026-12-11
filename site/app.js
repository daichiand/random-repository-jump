// 画面の動き。GitHub APIは呼ばず、同じサイトに置いた pool.json だけを読む。
import { normalizePool, Picker, githubUrl, isValidFullName, formatDate } from "./picker.js";

const $ = (id) => document.getElementById(id);
const els = {
  card: $("card"),
  owner: $("card-owner"),
  name: $("card-name"),
  desc: $("card-desc"),
  meta: $("card-meta"),
  note: $("card-note"),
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

let picker = null;
let current = null; // 表示中のリポジトリ
let busy = false;
let toastTimer = null;

function setLoading() {
  els.error.hidden = true;
  els.jump.hidden = false;
  els.jump.disabled = true;
  els.jumpLabel.textContent = "準備中…";
}

function setReady() {
  els.jump.disabled = false;
  els.jumpLabel.textContent = "ランダムに飛ぶ";
}

function setError() {
  els.jump.hidden = true;
  els.error.hidden = false;
  els.retry.focus();
}

function showToast(text) {
  els.toast.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (els.toast.textContent = ""), 3000);
}

function setMeta(field, value) {
  const row = els.meta.querySelector(`[data-field="${field}"]`);
  row.hidden = value == null || value === "";
  row.querySelector("dd").textContent = value == null ? "" : String(value);
}

/** カードに1件を出す。文字はすべて textContent で入れ、HTMLとしては解釈しない。 */
function render(repo, { nameOnly = false } = {}) {
  const url = githubUrl(repo.full_name);
  if (!url) return;
  current = repo;
  const [owner, name] = repo.full_name.split("/");
  els.owner.textContent = owner;
  els.name.textContent = name;
  els.desc.textContent = repo.description || "";
  els.desc.hidden = !repo.description;
  setMeta("language", repo.language);
  setMeta("stars", repo.stars == null ? null : repo.stars.toLocaleString("ja-JP"));
  setMeta("pushed", formatDate(repo.pushed_at));
  setMeta("license", repo.license);
  els.note.hidden = !nameOnly;
  els.note.textContent = nameOnly ? "共有されたリポジトリです。今日の候補一覧にないため、名前だけを表示しています。" : "";
  els.open.href = url;
  els.open.setAttribute("aria-label", `${repo.full_name} をGitHubで開く（新しいタブ）`);

  els.card.hidden = false;
  els.cardActions.hidden = false;
  els.jump.hidden = true;
  els.card.classList.remove("pop");
  void els.card.offsetWidth; // アニメーションをやり直す
  if (!reduceMotion) els.card.classList.add("pop");
}

function pickAndShow() {
  if (!picker || busy) return;
  const repo = picker.next();
  if (!repo) return;
  busy = true;
  const wait = reduceMotion ? 0 : ANIMATION_MS;
  document.body.classList.add("rolling");
  setTimeout(() => {
    document.body.classList.remove("rolling");
    render(repo);
    busy = false;
  }, wait);
}

function shareUrl(fullName) {
  const u = new URL(window.location.href);
  u.hash = "";
  // 名前は英数字・ハイフン・ドット・下線と "/" だけなので、"/" をそのまま残して読みやすくする
  u.search = `?r=${fullName}`;
  return u.toString();
}

async function share() {
  if (!current) return;
  const url = shareUrl(current.full_name);
  const title = `${current.full_name} | ランダムGitHubジャンプ`;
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

/** ?r=owner/repo で来たときは、そのリポジトリを最初に出す。 */
function showSharedFromUrl() {
  const r = new URLSearchParams(window.location.search).get("r");
  if (!r) return false;
  if (!isValidFullName(r)) {
    showToast("共有リンクの形式が正しくないため、無視しました");
    return false;
  }
  const found = picker.find(r);
  if (found) {
    picker.remember(found.full_name);
    render(found);
  } else {
    render({ full_name: r, description: "", language: null, stars: null, pushed_at: null, license: null }, { nameOnly: true });
  }
  return true;
}

async function load() {
  setLoading();
  try {
    const res = await fetch("pool.json", { cache: "no-cache" });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const pool = normalizePool(await res.json());
    if (pool.repos.length === 0) throw new Error("候補が0件です");
    picker = new Picker(pool.repos);
    const date = formatDate(pool.generatedAt);
    els.updated.textContent = date ? `候補の一覧: ${date}更新（${pool.repos.length.toLocaleString("ja-JP")}件）` : "";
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

// スペースキーで次へ。ボタンやリンクにフォーカスがあるときは、その要素の操作を優先する。
document.addEventListener("keydown", (e) => {
  if (e.key !== " " || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t instanceof Element && t.closest("button, a, input, textarea, select, [contenteditable]")) return;
  e.preventDefault();
  pickAndShow();
});

load();
