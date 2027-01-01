# ひだまり工房

イラストとセリフを合わせて、漫画風の動画（MP4）を作るツールです。ブラウザだけで動きます。

- 開く：https://mori790.github.io/hidamari-studio/ （パソコンの Chrome）
- 作品：台本と絵は、このリポジトリには入っていません。「作品ファイル」を開くと、使っているブラウザの中にだけ保存します。
- 声：手元の VOICEVOX（http://127.0.0.1:50021）を使います。初回だけ http://127.0.0.1:50021/setting の「Allow Origin」に `https://mori790.github.io` を入れ、VOICEVOX を起動し直します。

- ゆっくり音声：Mac の AquesTalkPlayer（公式アプリ）で作った WAV を取り込みます。
- 効果音：手元に保存した音を登録します。このリポジトリに音声ファイルは入っていません。

動画を公開するときは、使った声・絵・効果音それぞれの利用規約とライセンスを確認してください。

動画の書き出しに [mp4-muxer](https://github.com/Vanilagy/mp4-muxer)（MIT）を使っています。
