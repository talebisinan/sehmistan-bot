/**
 * Spells Turkish the way a Japanese speaker would say it, for the Japanese-only
 * VOICEVOX engine, in its exact-pronunciation notation: one phrase per word
 * joined by `/`, `'` after the stressed beat, `_` before a whispered one, and
 * `、` for pauses ("merhaba dünya" → メルハバ'/デュンヤ'). No I/O.
 */
type Row = readonly [a: string, i: string, u: string, e: string, o: string, ue: string, oe: string];

/** Consonant + vowel. `ue`/`oe` are ü/ö; ı is said like the Japanese u. */
const ROWS: Record<string, Row> = {
  "": ["ア", "イ", "ウ", "エ", "オ", "ユ", "オ"],
  b: ["バ", "ビ", "ブ", "ベ", "ボ", "ビュ", "ビョ"],
  c: ["ジャ", "ジ", "ジュ", "ジェ", "ジョ", "ジュ", "ジョ"],
  ç: ["チャ", "チ", "チュ", "チェ", "チョ", "チュ", "チョ"],
  d: ["ダ", "ディ", "ドゥ", "デ", "ド", "デュ", "ド"],
  f: ["ファ", "フィ", "フ", "フェ", "フォ", "フュ", "フォ"],
  g: ["ガ", "ギ", "グ", "ゲ", "ゴ", "ギュ", "ギョ"],
  h: ["ハ", "ヒ", "フ", "ヘ", "ホ", "ヒュ", "ヒョ"],
  k: ["カ", "キ", "ク", "ケ", "コ", "キュ", "キョ"],
  l: ["ラ", "リ", "ル", "レ", "ロ", "リュ", "リョ"],
  m: ["マ", "ミ", "ム", "メ", "モ", "ミュ", "ミョ"],
  n: ["ナ", "ニ", "ヌ", "ネ", "ノ", "ニュ", "ニョ"],
  p: ["パ", "ピ", "プ", "ペ", "ポ", "ピュ", "ピョ"],
  s: ["サ", "シ", "ス", "セ", "ソ", "シュ", "ソ"],
  ş: ["シャ", "シ", "シュ", "シェ", "ショ", "シュ", "ショ"],
  t: ["タ", "ティ", "トゥ", "テ", "ト", "テュ", "ト"],
  v: ["ヴァ", "ヴィ", "ヴ", "ヴェ", "ヴォ", "ヴ", "ヴォ"],
  y: ["ヤ", "イ", "ユ", "イェ", "ヨ", "ユ", "ヨ"],
  z: ["ザ", "ジ", "ズ", "ゼ", "ゾ", "ジュ", "ゾ"],
};
const SAME_AS: Record<string, string> = { j: "c", r: "l", q: "k", w: "v" };
const VOWELS = "aiueoüö";
/** A consonant with no vowel after it; `_` whispers the vowel Japanese has to add. */
const CODA: Record<string, string> = {
  c: "ジ", ç: "_チ", d: "ド", f: "_フ", h: "_フ", k: "_ク", n: "ン",
  p: "_プ", s: "_ス", ş: "_シュ", t: "_ト", y: "イ",
};

const ONES = ["", "bir", "iki", "üç", "dört", "beş", "altı", "yedi", "sekiz", "dokuz"];
const TENS = ["", "on", "yirmi", "otuz", "kırk", "elli", "altmış", "yetmiş", "seksen", "doksan"];

/** 1453 → "bin dört yüz elli üç". Very long numbers are read digit by digit. */
export function numberToTurkish(digits: string): string {
  const value = Number(digits);
  if (digits.length > 9) return [...digits].map((d) => ONES[Number(d)] || "sıfır").join(" ");
  if (value === 0) return "sıfır";
  const below1000 = (n: number) => {
    const hundreds = Math.floor(n / 100);
    return [hundreds > 1 ? ONES[hundreds] : "", hundreds > 0 ? "yüz" : "", TENS[Math.floor((n % 100) / 10)], ONES[n % 10]];
  };
  const millions = Math.floor(value / 1e6);
  const thousands = Math.floor((value % 1e6) / 1000);
  return [
    ...(millions > 0 ? [...below1000(millions), "milyon"] : []),
    ...(thousands > 1 ? below1000(thousands) : []),
    thousands > 0 ? "bin" : "",
    ...below1000(value % 1000),
  ].filter(Boolean).join(" ");
}

interface Beat {
  kana: string;
  /** Carries a vowel of the word itself, so it's a syllable's core. */
  core: boolean;
}

/** One word as a list of beats (morae). */
function wordToBeats(word: string): Beat[] {
  const beats: Beat[] = [];
  let lastVowel = -1;
  const isVowel = (char: string) => char !== "" && VOWELS.includes(char);
  const add = (kana: string, core = false) => beats.push({ kana, core });

  for (let i = 0; i < word.length; i++) {
    const letter = word[i]!;
    const next = word[i + 1] ?? "";

    if (letter === "ğ") {
      // Silent between vowels, otherwise it draws out the vowel before it.
      if (lastVowel >= 0 && !isVowel(next)) add("アイウエオウオ"[lastVowel]!);
    } else if (isVowel(letter)) {
      lastVowel = VOWELS.indexOf(letter);
      add(ROWS[""]![lastVowel]!, true);
    } else if (ROWS[letter]) {
      if (isVowel(next)) {
        lastVowel = VOWELS.indexOf(next);
        add(ROWS[letter][lastVowel]!, true);
        i++;
      } else if (next === letter) {
        // Double consonant: a held beat, or ン for m and n.
        add(letter === "m" || letter === "n" ? "ン" : "ッ");
      } else if (letter === "m" && (next === "b" || next === "p")) {
        add("ン");
      } else {
        add(CODA[letter] ?? ROWS[letter][2]);
      }
    }
  }
  return beats;
}

interface Clause {
  words: Beat[][];
  question: boolean;
}

function toClauses(text: string): Clause[] {
  const normalized = text
    .replace(/\d+/g, (digits) => ` ${numberToTurkish(digits)} `)
    .toLocaleLowerCase("tr")
    .replace(/[âà]/g, "a").replace(/[îí]/g, "i").replace(/û/g, "u").replace(/é/g, "e")
    .replace(/ı/g, "u")
    .replace(/x/g, "ks")
    .replace(/[jrqw]/g, (letter) => SAME_AS[letter]!)
    .replace(/['’]/g, "");

  return (normalized.match(/[^,;:.…!?\n]+[,;:.…!?\n]*/g) ?? [])
    .map((clause) => ({
      words: (clause.match(/[a-zçğöşü]+/g) ?? []).map(wordToBeats).filter((beats) => beats.length > 0),
      question: clause.includes("?"),
    }))
    .filter((clause) => clause.words.length > 0);
}

/** For talking, in exact-pronunciation notation; "" when there's nothing to pronounce. */
export function turkishToKana(text: string): string {
  return toClauses(text)
    .map(({ words, question }) => {
      const phrases = words.map((beats) => {
        // Turkish normally stresses the last syllable.
        const stress = Math.max(0, beats.findLastIndex((beat) => beat.core));
        return beats.map(({ kana }, i) => (i === stress ? `${kana}'` : kana)).join("");
      });
      return phrases.join("/") + (question ? "？" : "");
    })
    .join("、");
}

/** A syllable for singing: the part that's held, and quick sounds around it. */
export interface Syllable {
  before: string[];
  core: string;
  after: string[];
  endsWord: boolean;
  endsClause: boolean;
}

/** For singing: every syllable in order. */
export function turkishToSyllables(text: string): Syllable[] {
  return toClauses(text).flatMap(({ words }) => {
    const sung = words.flatMap((beats) => {
      const syllables: Syllable[] = [];
      let before: string[] = [];
      for (const beat of beats) {
        // The singing engine doesn't know フュ ("fü"); ヒュ is the closest it has.
        const kana = beat.kana.replace("_", "").replace("フュ", "ヒュ");
        if (beat.core) {
          syllables.push({ before, core: kana, after: [], endsWord: false, endsClause: false });
          before = [];
        } else if (syllables.length > 0) syllables.at(-1)!.after.push(kana);
        else before.push(kana);
      }
      // Vowelless words ("hmm") have no core: hold their last sound.
      if (syllables.length === 0) {
        syllables.push({ before: before.slice(0, -1), core: before.at(-1)!, after: [], endsWord: false, endsClause: false });
      }
      syllables.at(-1)!.endsWord = true;
      return syllables;
    });
    if (sung.length > 0) sung.at(-1)!.endsClause = true;
    return sung;
  });
}
