import { test, expect } from '@playwright/test';
import path from 'path';
import { pathToFileURL } from 'url';

// 試作のHTMLファイルの場所。
// 環境変数 GAME_HTML があればそれを使い、なければ同じ UnityProject の中の go-rogue を見る。
// (このテストのフォルダは UnityProject/game-tests/go-rogue-tests/tests、試作は UnityProject/go-rogue にある)
const GAME_HTML =
  process.env.GAME_HTML ??
  path.resolve(__dirname, '../../../go-rogue/囲碁ローグライト 試作.html');
// ファイルの場所を、ブラウザで開ける file:/// の形に変える
const GAME_URL = pathToFileURL(GAME_HTML).href;

test.describe('タイトル画面', () => {
  // 各テストの前に、試作を開く
  test.beforeEach(async ({ page }) => {
    await page.goto(GAME_URL);
  });

  test('ゲームの名前と「はじめる」ボタンが表示される', async ({ page }) => {
    await expect(page).toHaveTitle('囲碁ローグライト 試作');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('囲碁ローグライト');
    await expect(page.getByRole('button', { name: 'はじめる' })).toBeVisible();
  });

  test('難易度とキャラクターを3つずつ選べる', async ({ page }) => {
    // ボタンの名前が、その言葉で始まるものを探す（説明文の中の言葉と取り違えないため）
    for (const name of ['入門', '初級', '中級', '石工', '軽業師', '策士']) {
      await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeEnabled();
    }
  });

  test('難易度を押すと、その難易度が選ばれた状態になる', async ({ page }) => {
    const beginner = page.getByRole('button', { name: /^入門/ });
    const easy = page.getByRole('button', { name: /^初級/ });

    // 最初は「入門」が選ばれている（class に sel が付く）
    await expect(beginner).toHaveClass(/\bsel\b/);

    await easy.click();

    // 押したあとは「初級」が選ばれ、「入門」は選ばれていない
    await expect(easy).toHaveClass(/\bsel\b/);
    await expect(beginner).not.toHaveClass(/\bsel\b/);
  });
});

test.describe('プレイ記録（自動テストのときは送らない）', () => {
  test('タイトル画面の送信の設定が「送らない」になっている', async ({ page }) => {
    await page.goto(GAME_URL);
    await expect(page.getByText('プレイ記録の送信：送らない')).toBeVisible();
  });

  test('対局を勝ちにしても、記録を送らない', async ({ page }) => {
    // ページを開く前に、見張りを付けておく
    const sentToLog: string[] = []; // 記録の受け口（Google Apps Script）へのリクエスト
    const jsErrors: string[] = []; // ページで起きたJavaScriptのエラー
    page.on('request', (request) => {
      if (request.url().includes('script.google.com')) sentToLog.push(request.url());
    });
    page.on('pageerror', (error) => jsErrors.push(error.message));
    // 安全装置：送らない仕組みが壊れていても、本物の受け口には届かないように、ブラウザの中で止める
    // （止めても、送ろうとしたことは上の見張りに残る）
    await page.route(/script\.google\.com/, (route) => route.abort());

    await page.goto(GAME_URL);
    await page.getByRole('button', { name: 'はじめる' }).click();

    // 送信の確認（「プレイ記録の送信」の画面）は出ずに、最初の石選びが出る
    await expect(page.getByRole('heading', { name: /最初の専用石を1つ選ぶ/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'プレイ記録の送信' })).toHaveCount(0);

    // 3つの候補のうち、最初の1つを選ぶ
    await page.locator('#modal button.rcard').first().click();
    // 候補はランダム。「合体石」などを選ぶと「OK」を押す画面がはさまるので、出ていれば押す
    const ok = page.locator('#modal').getByRole('button', { name: 'OK' });
    if (await ok.isVisible()) await ok.click();

    // 第1章のマップに進み、1階の「対局」を選ぶ
    // （2階にも「対局」があるが、まだ押せない。押せるもの＝disabled でないものを選ぶ）
    await expect(page.getByRole('heading', { level: 1 })).toContainText('第1章');
    await page.getByRole('button', { name: '対局', exact: true, disabled: false }).click();

    // 対局の画面で、試作のテスト用の操作（Shift＋W）でその対局を勝ちにする
    await expect(page.locator('#g-bd')).toBeVisible();
    await page.keyboard.press('Shift+W');
    await expect(page.getByText('テスト用に勝ちにした。', { exact: false })).toBeVisible();

    // 対局の結果を送る場面を通っても、記録は1件も送られず、JavaScriptのエラーも出ていない
    expect(sentToLog).toEqual([]);
    expect(jsErrors).toEqual([]);
  });
});
