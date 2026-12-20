import { test, expect, type APIRequestContext } from '@playwright/test';
import { createHash } from 'node:crypto';

// ===== 設定(.env から読む) =====
// テスト用の受け口とテスト用のシートだけを使う。本物(β版の記録)には送らない
const RECEIVER_URL = process.env.RECEIVER_URL ?? '';
const RECEIVER_TOKEN = process.env.RECEIVER_TOKEN ?? '';
const SHEET_ID = process.env.SHEET_ID ?? '';
const SHEETS_API_KEY = process.env.SHEETS_API_KEY ?? '';
// Sheets API の場所。通常は変えない(テストの書き方を確かめるときに、まねの仕組みへ向けるためだけに使う)
const SHEETS_API_BASE = process.env.SHEETS_API_BASE ?? 'https://sheets.googleapis.com';

// 安全装置:本物の受け口の合言葉が入っていたら、1件も送らずに止める。
// 本物の受け口は、本物の合言葉でしか書き込まないので、これで本物の記録を汚さない
// 本物の合言葉そのものはコードに書かず、SHA-256 のハッシュだけを書いて比べる（リポジトリを公開しても合言葉が残らないように）
// なお、この合言葉は秘密の値ではない（ゲームのページを開けば見える。たまたま届いた関係ない送信をはじく程度の役目）。
// ここでは「本物に送らないための目印」として比べているだけで、秘密の値をハッシュにして守っているわけではない
// 1つ目は今の本物（2026-12-20 から。Unity 版が送る先）、2つ目は前の本物（ブラウザ試作が送る先）。
// 前の値を戻してしまっても本物に送らないように、前の合言葉も残しておく（2026-12-20 作者の判断）。合言葉を変えたら、ここに足す（消さない）
const PRODUCTION_TOKEN_SHA256 = [
  '933faf4be75fea131ee08d7ccfe46173f78d9f6a8dbf29b46a3f5f064e766951',
  '652934b5f841c56a8a06eeaf860100703a29303e6328ff5ee70780cbfd33773d',
];
if (PRODUCTION_TOKEN_SHA256.includes(createHash('sha256').update(RECEIVER_TOKEN).digest('hex'))) {
  throw new Error('RECEIVER_TOKEN に本物の受け口の合言葉が入っています。テスト用の合言葉にしてください');
}

// 受け口は1つのシートに順に書き込むので、テストは同時に動かさず、上から1件ずつ動かす
// (playwright.config.ts の api プロジェクトで fullyParallel: false にしている)
// Google の応答は遅いことがあるので、1件あたりの制限時間を長めにする
test.setTimeout(60_000);
// .env がそろっていなければ、テストを飛ばす(失敗にはしない)
test.skip(
  !RECEIVER_URL || !RECEIVER_TOKEN || !SHEET_ID || !SHEETS_API_KEY,
  '.env に RECEIVER_URL・RECEIVER_TOKEN・SHEET_ID・SHEETS_API_KEY がないため、APIテストを飛ばします',
);

// battle タブの列(受け口の COLUMNS と同じ順番)
const BATTLE_COLUMNS = [
  'received_at', 'kind', 'ver', 'pid', 'device', 'sent_at',
  'run_id', 'chara', 'diff', 'ch', 'floor', 'node', 'cpu', 'size', 'komi', 'phase2', 'result',
  'margin', 'p_score', 'c_score', 'p_moves', 'c_moves', 'hp_before', 'hp_after', 'sealed', 'passes',
  'res_used', 'secs', 'deck', 'used',
];

// ===== 補助の関数 =====

// テストごとに違う目印を作る。シートの中から、そのテストで書いた行を見分けるために pid に入れる
let counter = 0;
function newMarker(label: string): string {
  counter += 1;
  return `qa-auto_${label}_${Date.now()}_${counter}`;
}

// 受け口に POST する。本文は文字のまま送る(ゲームと同じく text/plain が既定)。返ってきた JSON を返す
async function send(
  request: APIRequestContext,
  body: string,
  contentType = 'text/plain;charset=utf-8',
): Promise<Record<string, unknown>> {
  const response = await request.post(RECEIVER_URL, { headers: { 'Content-Type': contentType }, data: body });
  // Google Apps Script は、成功でも失敗でもステータスは 200。成否は本文の ok で見る
  expect(response.status(), '受け口のステータス').toBe(200);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`受け口の返事が JSON ではありません: ${text.slice(0, 200)}`);
  }
}

// 記録を送るときの本文を作る(合言葉はテスト用の正しいもの)
function makeBody(kind: string, data: Record<string, unknown>): string {
  return JSON.stringify({ token: RECEIVER_TOKEN, kind, from: 'playwright', data });
}

// どの種類の記録にも入る共通の項目
function commonData(kind: string, marker: string): Record<string, unknown> {
  return { kind, ver: 'qa-auto', pid: marker, device: 'pc', sent_at: '2026-12-09T14:00:00.000Z' };
}

// Sheets API でシートの範囲を読む。値は「見た目の文字」ではなく、入っている種類のまま読む
async function readRange(request: APIRequestContext, range: string): Promise<unknown[][]> {
  const url =
    `${SHEETS_API_BASE}/v4/spreadsheets/${SHEET_ID}/values/${encodeURIComponent(range)}` +
    `?valueRenderOption=UNFORMATTED_VALUE&key=${SHEETS_API_KEY}`;
  const response = await request.get(url);
  expect(response.ok(), `シートを読めること(${range})`).toBeTruthy();
  const json = await response.json();
  return json.values ?? [];
}

// タブの1行を「見出し → 値」の形にして返す。行の終わりの空欄は API が省くので、空の文字で埋める
async function readRecord(request: APIRequestContext, sheet: string, row: number): Promise<Record<string, unknown>> {
  const [header] = await readRange(request, `${sheet}!1:1`);
  const [values = []] = await readRange(request, `${sheet}!${row}:${row}`);
  const record: Record<string, unknown> = {};
  (header as string[]).forEach((name, i) => (record[name] = values[i] ?? ''));
  return record;
}

// タブの行数(見出しを含む)
async function countRows(request: APIRequestContext, sheet: string): Promise<number> {
  return (await readRange(request, `${sheet}!A:A`)).length;
}

// log タブの最後の行
async function lastLogRow(request: APIRequestContext): Promise<unknown[]> {
  const rows = await readRange(request, 'log!A:D');
  return rows[rows.length - 1] ?? [];
}

// ===== 1. 受け付けるかどうか =====
test.describe('受け付けるかどうか', () => {
  test('GET では生きていることだけを返す', async ({ request }) => {
    const response = await request.get(RECEIVER_URL);
    expect(await response.json()).toEqual({ ok: true, msg: 'alive' });
  });

  // 合言葉がおかしい4つの場面を、同じ手順で確かめる。右側は本文の token の部分
  const badTokens: Array<[string, Record<string, unknown>]> = [
    ['違う', { token: 'wrong-token' }],
    ['ない', {}], // token の項目そのものがない
    ['空の', { token: '' }],
    ['数値の', { token: 12345 }],
  ];
  for (const [label, tokenPart] of badTokens) {
    test(`合言葉が${label}ときは、記録せず token のエラーを返す`, async ({ request }) => {
      const before = await countRows(request, 'battle');
      const data = commonData('battle', newMarker('token'));
      const result = await send(request, JSON.stringify({ ...tokenPart, kind: 'battle', from: 'playwright', data }));
      expect(result).toEqual({ ok: false, error: 'token' });
      expect(await countRows(request, 'battle')).toBe(before);
    });
  }

  test('本文が JSON でないときは、記録せずエラーを返す', async ({ request }) => {
    const before = await countRows(request, 'battle');
    const result = await send(request, 'これはJSONではない');
    expect(result.ok).toBe(false);
    expect(String(result.error)).toContain('SyntaxError');
    expect(await countRows(request, 'battle')).toBe(before);
  });

  test('本文が空のときは、記録せずエラーを返す(止まらない)', async ({ request }) => {
    const before = await countRows(request, 'battle');
    const result = await send(request, '');
    expect(result.ok).toBe(false);
    expect(await countRows(request, 'battle')).toBe(before);
  });

  test('Content-Type が application/json でも、ふつうに記録する', async ({ request }) => {
    const marker = newMarker('json');
    const result = await send(request, makeBody('battle', commonData('battle', marker)), 'application/json');
    expect(result).toMatchObject({ ok: true, sheet: 'battle' });
    expect((await readRecord(request, 'battle', Number(result.row))).pid).toBe(marker);
  });
});

// ===== 2. 記録の種類とタブ =====
test.describe('記録の種類とタブ', () => {
  for (const kind of ['battle', 'run', 'consent']) {
    test(`${kind} は ${kind} タブに入り、返り値の row が書いた行を指す`, async ({ request }) => {
      const marker = newMarker(kind);
      const result = await send(request, makeBody(kind, commonData(kind, marker)));
      expect(result).toMatchObject({ ok: true, sheet: kind });
      const record = await readRecord(request, kind, Number(result.row));
      expect(record.kind).toBe(kind);
      expect(record.pid).toBe(marker);
    });
  }

  test('知らない種類は、log タブに「日時・種類・送り元・中身」で入る', async ({ request }) => {
    const marker = newMarker('move');
    const data = { kind: 'move', pid: marker, x: 3, y: 4 };
    const result = await send(request, makeBody('move', data));
    expect(result).toEqual({ ok: true, sheet: 'log' });
    const [receivedAt, kind, from, json] = await lastLogRow(request);
    expect(typeof receivedAt).toBe('number'); // 日時は数(シートの日時の内部の表し方)で読める
    expect(kind).toBe('move');
    expect(from).toBe('playwright');
    expect(JSON.parse(String(json))).toEqual(data);
  });

  test('種類が data.kind と kind で食い違うときは、data.kind が優先される', async ({ request }) => {
    const marker = newMarker('mismatch');
    // 本文の kind は run、data.kind は consent
    const result = await send(request, makeBody('run', commonData('consent', marker)));
    expect(result).toMatchObject({ ok: true, sheet: 'consent' });
    expect((await readRecord(request, 'consent', Number(result.row))).pid).toBe(marker);
  });

  test('種類が空のときは、log タブに入る', async ({ request }) => {
    const marker = newMarker('empty');
    const result = await send(request, makeBody('', { kind: '', pid: marker }));
    expect(result).toEqual({ ok: true, sheet: 'log' });
    const [, kind, , json] = await lastLogRow(request);
    expect(kind).toBe('');
    expect(String(json)).toContain(marker);
  });

  // 観点 B-8(2026-12-11 に作者が自動化すると決めた)
  // 種類の名前が、JavaScript のオブジェクトがもともと持っている名前のとき。仕様では「知らない種類」なので log タブに入るはず。
  // 受け口は COLUMNS[kind] で知っている種類かを決めているので、これらの名前は「知っている種類」と誤って判定されるおそれがある。
  // 中身の違う3つ(toString と constructor は関数、__proto__ はオブジェクト)を、同じ手順で確かめる
  for (const name of ['toString', 'constructor', '__proto__']) {
    test(`種類が ${name} のときは、知らない種類として log タブに入る`, async ({ request }) => {
      const marker = newMarker(`proto-${name}`);
      const result = await send(request, makeBody(name, { kind: name, pid: marker }));
      expect(result).toEqual({ ok: true, sheet: 'log' });
      // log タブの最後の行の「種類」がその名前で、中身にこのテストの目印が入っている
      const [, kind, , json] = await lastLogRow(request);
      expect(kind).toBe(name);
      expect(String(json)).toContain(marker);
    });
  }

  // 【確認事項】今の動きを記録しておくテスト。意図どおりかは未確認
  test('【確認事項】data がなく kind だけあるときは、ほぼ空の行が入る(今の動き)', async ({ request }) => {
    const result = await send(request, JSON.stringify({ token: RECEIVER_TOKEN, kind: 'battle', from: 'playwright' }));
    expect(result).toMatchObject({ ok: true, sheet: 'battle' });
    const record = await readRecord(request, 'battle', Number(result.row));
    expect(typeof record.received_at).toBe('number'); // 受け取った日時だけが入る
    expect(record.kind).toBe('');
    expect(record.pid).toBe('');
  });
});

// ===== 3. 列と値 =====
test.describe('列と値', () => {
  test('battle タブの見出しが、仕様の順番どおりに並ぶ', async ({ request }) => {
    const [header] = await readRange(request, 'battle!1:1');
    expect(header).toEqual(BATTLE_COLUMNS);
  });

  test('値の種類が保たれ、足りない項目は空欄、仕様にない項目は保存されない', async ({ request }) => {
    const marker = newMarker('values');
    const data = {
      ...commonData('battle', marker),
      run_id: marker, chara: 'mason', diff: 0, komi: 6.5, phase2: true, margin: -2.5,
      deck: { normal: 8, tsumi: 1 }, used: ['normal', 'tsumi'],
      extra_field: 'このテストだけの項目', // 仕様にない項目
      // p_moves などは送らない
    };
    const result = await send(request, makeBody('battle', data));
    const record = await readRecord(request, 'battle', Number(result.row));

    expect(typeof record.received_at).toBe('number'); // 受け口の時刻(日時)
    expect(record.sent_at).toBe('2026-12-09T14:00:00.000Z'); // 端末の時刻は文字のまま
    expect(record.diff).toBe(0);
    expect(record.komi).toBe(6.5);
    expect(record.margin).toBe(-2.5);
    expect(record.phase2).toBe(true);
    expect(record.deck).toBe('{"normal":8,"tsumi":1}'); // オブジェクトは JSON の文字列
    expect(record.used).toBe('["normal","tsumi"]'); // 配列も JSON の文字列
    expect(record.p_moves).toBe(''); // 送らなかった項目は空欄(列はずれない)
    expect(Object.keys(record)).not.toContain('extra_field'); // 仕様にない項目の列はできない
  });

  // 観点 C-8(2026-12-11 に作者が広げると決めた)。true だけでなく false も、文字の "true"・"false" ではなく真偽値で入るか。
  // phase2 と sealed の両方で、true と false の組み合わせを2行に分けて送る
  test('真偽値は、true も false も真偽値のまま入る', async ({ request }) => {
    const cases = [
      { phase2: false, sealed: true },
      { phase2: true, sealed: false },
    ];
    for (const values of cases) {
      const marker = newMarker('bool');
      const result = await send(request, makeBody('battle', { ...commonData('battle', marker), ...values }));
      const record = await readRecord(request, 'battle', Number(result.row));
      expect(record.pid).toBe(marker); // 自分が書いた行を読んでいることの確認
      expect(record.phase2).toBe(values.phase2); // toBe は型まで比べるので、文字の "false" や空欄では通らない
      expect(record.sealed).toBe(values.sealed);
    }
  });

  test('配列の中の null は、JSON の中に null のまま残る', async ({ request }) => {
    const marker = newMarker('null');
    const result = await send(request, makeBody('run', { ...commonData('run', marker), rewards: [null, 'niko'] }));
    const record = await readRecord(request, 'run', Number(result.row));
    expect(record.rewards).toBe('[null,"niko"]');
  });

  test('日本語・絵文字・改行が、文字化けせずに残る', async ({ request }) => {
    const marker = newMarker('text');
    const text = '見習い😀\n2行目';
    const result = await send(request, makeBody('battle', { ...commonData('battle', marker), cpu: text }));
    expect((await readRecord(request, 'battle', Number(result.row))).cpu).toBe(text);
  });

  // スプレッドシートが文字を勝手に変換しないか。
  // 以前は仕様で決まっておらず【確認事項】としていた。このテストで4つとも化けることがわかり、
  // 2026-12-10 に受け口を直して「文字は送ったとおりに残る」を仕様にした(docs/receiver-api.md の「値の入れ方」)。
  // そのため【確認事項】の印を外した。期待の中身は変えていない
  const autoConvert: Array<[string, string]> = [
    ['= で始まる文字(式に化けないか)', '=1+1'],
    ['0 で始まる番号(数値に化けないか)', '0123'],
    ['+ で始まる文字(数値に化けないか)', '+81'],
    ['日付に見える文字(日付に化けないか)', '2026-12-09'],
  ];
  for (const [label, value] of autoConvert) {
    test(`${label}は、送ったとおりの文字で残る`, async ({ request }) => {
      const marker = newMarker('convert');
      const result = await send(request, makeBody('battle', { ...commonData('battle', marker), cpu: value }));
      expect((await readRecord(request, 'battle', Number(result.row))).cpu).toBe(value);
    });
  }
});
