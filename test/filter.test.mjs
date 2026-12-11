import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createFilter } from "../scripts/lib/filter.mjs";

const bannedWords = JSON.parse(readFileSync(new URL("../config/banned-words.json", import.meta.url)));
const f = createFilter({ bannedWords, blocklist: { repos: ["Bad/Repo"] } });

test("禁止語に当たるものを外す", () => {
  for (const t of ["Free Robux generator", "discord token_grabber", "TokenGrabber", "best casino bot", "aimbot for game", "エロ画像まとめ", "Minecraft mod menu", "xxx videos"]) {
    assert.equal(f.hasBannedWord(t), true, t);
  }
});

test("似ているだけの普通の言葉は外さない", () => {
  for (const t of ["Sussex weather data", "crackers recipe", "Cheat sheet for Go", "screen grabber utility", "dependency injector", "time slot booking", "Concrete crack detection", "Rat genome analysis"]) {
    assert.equal(f.hasBannedWord(t), false, t);
  }
});

test("一覧の段階: 説明文なし・フォーク・除外リストを外す", () => {
  assert.equal(f.passesListStage({ full_name: "a/b", description: "ok", fork: false }), true);
  assert.equal(f.passesListStage({ full_name: "a/b", description: "  ", fork: false }), false);
  assert.equal(f.passesListStage({ full_name: "a/b", description: null, fork: false }), false);
  assert.equal(f.passesListStage({ full_name: "a/b", description: "ok", fork: true }), false);
  assert.equal(f.passesListStage({ full_name: "bad/repo", description: "ok", fork: false }), false);
});

test("詳細の段階: アーカイブ済みや無効化を外す", () => {
  const base = { full_name: "a/b", description: "ok", isPrivate: false, isFork: false, isArchived: false, isDisabled: false, isLocked: false };
  assert.equal(f.passesDetailStage(base), true);
  assert.equal(f.passesDetailStage({ ...base, isArchived: true }), false);
  assert.equal(f.passesDetailStage({ ...base, isDisabled: true }), false);
  assert.equal(f.passesDetailStage({ ...base, description: "" }), false);
});
