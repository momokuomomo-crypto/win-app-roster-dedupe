const { test } = require('node:test');
const assert = require('node:assert');
const core = require('../core.js');

// "氏名,住所\n山田太郎,東京都\n" の Shift_JIS バイト列（csv-encoding-fix のテストと同一素材）
const SJIS = new Uint8Array([
  0x8e,0x81,0x96,0xbc,0x2c,0x8f,0x5a,0x8f,0x8a,0x0a,
  0x8e,0x52,0x93,0x63,0x91,0xbe,0x98,0x59,0x2c,0x93,0x8c,0x8b,0x9e,0x93,0x73,0x0a
]);

test('Shift_JISを検出して正しく読める', () => {
  const d = core.detectEncoding(SJIS);
  assert.strictEqual(d.encoding, 'shift_jis');
  assert.strictEqual(core.decode(SJIS, d.encoding), '氏名,住所\n山田太郎,東京都\n');
});

test('UTF-8（BOMなし／あり）を検出する', () => {
  const plain = new TextEncoder().encode('氏名,住所\n');
  assert.strictEqual(core.detectEncoding(plain).encoding, 'utf-8');
  assert.strictEqual(core.detectEncoding(plain).bom, false);
  const bom = core.encodeUtf8('氏名,住所\n', true);
  const d = core.detectEncoding(bom);
  assert.strictEqual(d.encoding, 'utf-8');
  assert.strictEqual(d.bom, true);
  assert.strictEqual(core.decode(bom, 'utf-8'), '氏名,住所\n');
});

test('CSV解析と書き出し（引用符・改行・カンマ）', () => {
  const rows = core.parseCsv('氏名,備考\n"山田,太郎","1行目\n2行目"\n佐藤,なし\n', ',');
  assert.deepStrictEqual(rows[1], ['山田,太郎', '1行目\n2行目']);
  const text = core.serializeCsv(rows, ',');
  assert.deepStrictEqual(core.parseCsv(text, ','), rows);
});

test('区切り文字を推定する', () => {
  assert.strictEqual(core.detectDelimiter('a,b,c\n1,2,3'), ',');
  assert.strictEqual(core.detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
});

test('見出しから列の種類とキー列を推定する', () => {
  const headers = ['氏名', 'フリガナ', '電話番号', 'メールアドレス', '住所'];
  assert.deepStrictEqual(headers.map(core.classifyHeader), ['name', 'kana', 'phone', 'email', 'address']);
  assert.deepStrictEqual(core.suggestKeyColumns(headers), [0, 2, 3]);
  assert.deepStrictEqual(core.suggestKeyColumns(['備考', '住所']), []);
});

test('氏名キーは全角・半角と空白のゆれを同一視する', () => {
  assert.strictEqual(core.normalizeKey('山田　太郎', 'name'), core.normalizeKey('山田 太郎', 'name'));
  assert.strictEqual(core.normalizeKey('山田太郎', 'name'), core.normalizeKey(' 山田 太郎 ', 'name'));
  assert.strictEqual(core.normalizeKey('ＴＡＲＯ', 'other'), core.normalizeKey('taro', 'other'));
});

test('フリガナキーはひらがな・半角カナをカタカナへ寄せる', () => {
  assert.strictEqual(core.normalizeKey('やまだ たろう', 'kana'), 'ヤマダタロウ');
  assert.strictEqual(core.normalizeKey('ﾔﾏﾀﾞ ﾀﾛｳ', 'kana'), 'ヤマダタロウ');
});

test('電話キーはハイフン・全角・+81のゆれを同一視する', () => {
  const key = core.normalizeKey('090-1234-5678', 'phone');
  assert.strictEqual(core.normalizeKey('09012345678', 'phone'), key);
  assert.strictEqual(core.normalizeKey('０９０ー１２３４ー５６７８', 'phone'), key);
  assert.strictEqual(core.normalizeKey('+81-90-1234-5678', 'phone'), key);
  assert.strictEqual(core.normalizeKey('(090) 1234-5678', 'phone'), key);
});

test('電話の表示統一（ハイフン区切り）', () => {
  assert.strictEqual(core.formatPhone('09012345678'), '090-1234-5678');
  assert.strictEqual(core.formatPhone('0312345678'), '03-1234-5678');
  assert.strictEqual(core.formatPhone('0120123456'), '0120-123-456');
  assert.strictEqual(core.unifyValue('０９０１２３４５６７８', 'phone'), '090-1234-5678');
});

test('メールキーは大文字小文字と全角を同一視する', () => {
  assert.strictEqual(core.normalizeKey('Taro@Example.JP ', 'email'), 'taro@example.jp');
  assert.strictEqual(core.normalizeKey('ｔａｒｏ＠example.jp', 'email'), 'taro@example.jp');
  assert.strictEqual(core.unifyValue('Taro@Example.JP', 'email'), 'taro@example.jp');
});

test('郵便番号の統一（7桁はハイフン区切り）', () => {
  assert.strictEqual(core.unifyValue('1000001', 'postal'), '100-0001');
  assert.strictEqual(core.normalizeKey('100-0001', 'postal'), core.normalizeKey('1000001', 'postal'));
});

test('重複検出：キー一致のグループと件数を返す', () => {
  const headers = ['氏名', '電話番号', 'メールアドレス'];
  const kinds = headers.map(core.classifyHeader);
  const rows = [
    ['山田 太郎', '090-1234-5678', 'taro@example.jp'],
    ['佐藤 花子', '080-1111-2222', 'hana@example.jp'],
    ['山田　太郎', '09012345678', 'TARO@example.jp'],
    ['山田 太郎', '090-9999-0000', 'taro@example.jp']
  ];
  const byPhone = core.findDuplicates(rows, [1], kinds); // 電話列のみ
  assert.strictEqual(byPhone.groupCount, 1);
  assert.deepStrictEqual(byPhone.groups[0].rows.map((r) => r.rowNumber), [2, 4]);
  const byNamePhone = core.findDuplicates(rows, [0, 1], kinds);
  assert.strictEqual(byNamePhone.groupCount, 1);
  assert.strictEqual(byNamePhone.extraRowCount, 1);
  assert.deepStrictEqual(byNamePhone.groups[0].rows.map((r) => r.index), [0, 2]);
});

test('重複検出：キーが空の行は判定から外す', () => {
  const kinds = ['name', 'phone'];
  const rows = [
    ['山田 太郎', ''],
    ['山田　太郎', ''],
    ['佐藤 花子', '080-1111-2222']
  ];
  const result = core.findDuplicates(rows, [0, 1], kinds);
  assert.strictEqual(result.groupCount, 0);
  assert.strictEqual(result.skippedKeyRows, 2);
});

test('出力生成：表記ゆれ統一だけ（行数は変わらない）', () => {
  const headers = ['氏名', '電話番号', 'メールアドレス'];
  const kinds = headers.map(core.classifyHeader);
  const rows = [
    ['山田　太郎', '０９０１２３４５６７８', 'Taro@Example.JP'],
    ['佐藤 花子', '08011112222', 'hana@example.jp']
  ];
  const out = core.buildOutput(headers, rows, kinds, { unify: true, removeDuplicates: false, keyColumns: [0] });
  assert.strictEqual(out.outputRowCount, 2);
  assert.strictEqual(out.removedCount, 0);
  assert.deepStrictEqual(out.rows[1], ['山田 太郎', '090-1234-5678', 'taro@example.jp']);
  // 元データは変更されていない
  assert.strictEqual(rows[0][1], '０９０１２３４５６７８');
});

test('出力生成：重複を1件にまとめると余分な行が消える', () => {
  const headers = ['氏名', '電話番号'];
  const kinds = headers.map(core.classifyHeader);
  const rows = [
    ['山田 太郎', '090-1234-5678'],
    ['山田　太郎', '09012345678'],
    ['佐藤 花子', '080-1111-2222'],
    ['鈴木 一郎', '']
  ];
  const out = core.buildOutput(headers, rows, kinds, { unify: true, removeDuplicates: true, keyColumns: [0, 1] });
  assert.strictEqual(out.outputRowCount, 3); // キーが空の行は残る
  assert.strictEqual(out.removedCount, 1);
  assert.deepStrictEqual(out.rows[1], ['山田 太郎', '090-1234-5678']);
});

test('統一したCSVを serialize → parse で往復できる', () => {
  const headers = ['氏名', '備考'];
  const kinds = headers.map(core.classifyHeader);
  const rows = [['山田　太郎', 'a,b'], ['佐藤 花子', ' "引用" ']];
  const out = core.buildOutput(headers, rows, kinds, { unify: true, removeDuplicates: false });
  const parsed = core.parseCsv(core.serializeCsv(out.rows, ','), ',');
  assert.deepStrictEqual(parsed, out.rows);
});

test('空・BOMのみ・バイナリを判定できる／ファイル上限は50MB', () => {
  assert.strictEqual(core.isBomOnly(new Uint8Array([0xef, 0xbb, 0xbf])), true);
  assert.strictEqual(core.isProbablyBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01])), true);
  assert.strictEqual(core.isProbablyBinary(SJIS), false);
  assert.strictEqual(core.MAX_FILE_BYTES, 50 * 1024 * 1024);
});

test('プレビューの行数・列数・セル長に上限がある', () => {
  const rows = Array.from({ length: 100 }, (_, i) => ['あ'.repeat(300), String(i)]);
  const preview = core.previewRows(rows, 10, 1, 50);
  assert.strictEqual(preview.length, 10);
  assert.strictEqual(preview[0].length, 1);
  assert.ok(preview[0][0].endsWith('…'));
});
