import { describe, expect, it } from "vitest";

/**
 * 対訳の抜けは実行するまで気づけない。
 *
 * `chrome.i18n.getMessage` は見つからないキーに空文字を返すので、片方の言語だけ
 * ボタンの文字が消える。ここで機械的に突き合わせておく。
 *
 * ファイルは `import.meta.glob` で読む。`node:fs` を使うと tsconfig の `types` に
 * node を足すことになり、拡張の本体には要らない依存が増えるため。
 */

type Entry = { message: string; placeholders?: Record<string, unknown> };
type Messages = Record<string, Entry>;

const rawLocales = import.meta.glob("../public/_locales/*/messages.json", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const rawSources = import.meta.glob("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** パスから言語名だけ取り出した対訳表。 */
const locales = new Map<string, Messages>(
  Object.entries(rawLocales).map(([path, text]) => {
    const parts = path.split("/");
    return [parts[parts.length - 2] ?? path, JSON.parse(text) as Messages];
  }),
);

/** 基準にする言語。manifest の `default_locale` と同じ。 */
const en = locales.get("en") ?? {};

/** 対応している言語。README とストアの説明文に並べている 8 つと同じ。 */
const LANGUAGES = ["de", "en", "es", "fr", "ja", "ko", "pt_BR", "ru"];

/** ストアの概要欄に入る文字数の上限。超えるとアップロードで弾かれる。 */
const SUMMARY_LIMIT = 132;

/**
 * 文面に書かれた `$NAME$` 形式の差し込みを取り出す。
 *
 * @param text 対訳の文面
 * @returns 差し込みの名前を小文字にして並べたもの
 */
function tokens(text: string): string[] {
  return [...text.matchAll(/\$([A-Za-z0-9_]+)\$/g)].map((m) => m[1].toLowerCase()).sort();
}

describe("locales", () => {
  it("ships the languages the store listing promises", () => {
    expect([...locales.keys()].sort()).toEqual(LANGUAGES);
  });

  it("has the same keys in every language", () => {
    for (const [name, messages] of locales) {
      expect(Object.keys(messages).sort(), name).toEqual(Object.keys(en).sort());
    }
  });

  it("leaves no message empty", () => {
    for (const [name, messages] of locales) {
      for (const [key, entry] of Object.entries(messages)) {
        expect(entry.message.length, `${name}/${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("declares the same placeholders in every language", () => {
    for (const [name, messages] of locales) {
      for (const key of Object.keys(en)) {
        expect(Object.keys(messages[key]?.placeholders ?? {}), `${name}/${key}`).toEqual(
          Object.keys(en[key].placeholders ?? {}),
        );
      }
    }
  });

  // 宣言だけ残して文面から `$KEY$` を落とすと、押すキーが画面に出なくなる。
  it("uses the same placeholders in the text of every language", () => {
    for (const [name, messages] of locales) {
      for (const key of Object.keys(en)) {
        expect(tokens(messages[key]?.message ?? ""), `${name}/${key}`).toEqual(
          tokens(en[key].message),
        );
      }
    }
  });

  it("keeps the store summary within the limit", () => {
    for (const [name, messages] of locales) {
      expect(messages.appDesc?.message.length, name).toBeLessThanOrEqual(SUMMARY_LIMIT);
    }
  });
});

describe("keys used in src", () => {
  const used = new Set<string>();
  for (const text of Object.values(rawSources)) {
    for (const m of text.matchAll(/\bmessage\("([A-Za-z0-9_]+)"/g)) {
      used.add(m[1]);
    }
    // TOOLS が持つ labelKey は message() を通さずに書かれている。
    for (const m of text.matchAll(/labelKey: "([A-Za-z0-9_]+)"/g)) {
      used.add(m[1]);
    }
  }

  it("finds the keys at all, so this test cannot pass by looking at nothing", () => {
    expect(used.size).toBeGreaterThan(10);
  });

  it("has every used key translated", () => {
    for (const [name, messages] of locales) {
      for (const key of [...used].sort()) {
        expect(messages, `${name} is missing ${key}`).toHaveProperty(key);
      }
    }
  });
});
