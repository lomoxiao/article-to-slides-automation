# 動画生成スパイク結果（schema v2）

## 採用構成

- HyperFramesは`0.7.87`へ固定し、映像の`lint`、`check --strict`、`snapshot`、`render`とブラウザ管理に使用する。
- 日本語音声は、`TTS_PROVIDER=gemini`ならGemini TTSで場面単位に合成する。それ以外と、Geminiで作れなかったときはKokoro-82M＋Misaki日本語フロントエンド＋UniDicをローカル実行する（字幕の句ごとに合成）。
- 字幕は音声認識を使わず、VideoPlanの`captionPhrases`を個別にTTSし、変換後WAVの実測時間から生成する。Geminiの場合は、場面の音声を声の間で句に分けた長さを使い、結合・分割も再TTSせず音声の切り貼りで行う。
- 外部画像、CDN、外部フォント、クラウドレンダリングは使用しない。

## 字幕と時間契約

各シーンは1〜3件の意味単位フレーズを持つ。空白を除いた連結結果はナレーションと完全一致しなければならない。

1. フレーズごとにraw WAVを生成し、FFprobeで尺を測る。
2. 合格は55〜70秒。外れたときは60秒を目標にナレーションを1回だけ書き直し、それでも外れた分は共通の`atempo`係数（0.9〜1.1）で全フレーズを合わせる。
3. 変換後WAVを再計測し、累積値だけから`CaptionCue`とシーン境界を確定する。
4. 1.5秒未満は同一シーンの隣接フレーズと結合して再TTSする。
5. 5.9秒を超える字幕は、句読点や助詞の切れ目で2つに分けて再TTSする。分けても1.5〜6秒に収まらない場合だけ`CAPTION_DURATION_INVALID`として停止する。

生成結果は`captions.json`へ保存する。字幕は最大2行で、文字単位の切替やカラオケ式ハイライトは行わない。画面の見出し・補足・図解にも出てくる語を、1字幕につき2語まで色で強調する。

## 音声ミックス

ナレーションにBGMと効果音（場面転換、図解の登場）をffmpegで重ね、全体を約-15 LUFS、ピーク-2 dBに整えた`audio/program.wav`を動画に使う。素材はすべてCC0で、出典は`assets/video/audio/CREDITS.md`に記録する。BGMは`VIDEO_BGM_ENABLED=false`で外せる。

## 映像契約

見た目は`infographic-v1`の1種類で、象牙色の背景に青緑・赤・桃・紺を平塗りし、画面全体を図解に使う（`infographic.ts`、配色は`infographicStyle.ts`）。CSSとインラインSVGだけで描画し、動きはすべてGSAPのtimelineに置く。文字は枠に合わせて大きさを計算し、長い文は円や列ではなく横長の四角に置く。

- 台本の画面: `title`、`keypoints`、`steps`、`compare`、`number`、`quote`、`summary`
- リッチ図解: `opening`、`statement`、`closing`、`topology`、`migration`、`cycle`、`loop`、`timeline`、`branch`、`cause-effect`、`layers`、`gates`、`metric`、`chart`（棒・折れ線）、`code`、`screen`
- 構成の型: `news`、`explain`、`compare`、`story`。中の3区切りを画面左上の札で示し、区切りの変わり目は円の切り替えにする

グラフの項目名と数値、コードの行、画面の文言は、その場面の`evidence`（記事からの完全一致の引用）にあるものだけを受け付ける。ほかの図解も、場面に出ていない数字は受け付けない。裏付けの無い場面は台本どおりの画面に戻す。記事の画像は使わない。

HyperFrames 0.7.87には`build`コマンドがないため、完成ゲートは次の順序とする。

```text
lint -> check --strict -> snapshot -> render
```

## セットアップと確認

標準セットアップに音声認識モデルは含めない。既存環境に残る旧モデルキャッシュは自動削除しない。

```powershell
npm run video:tts:setup
npm run video:browser:setup
npm run video:preflight:smoke
npm run video:template:smoke
```

テンプレートスモークでは14件の意味単位字幕を含む約60秒、1920x1080、H.264/AACのMP4生成を確認した。
