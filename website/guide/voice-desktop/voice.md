# Voice mode

In the web app and the desktop app you can talk to your agents.

- **Dictation**: click the mic in the composer and speak. The text lands in the draft without being sent, so you can fix it first.
- **Conversation**: hands-free. Speak, and when you stop the turn is transcribed and sent. The reply is read aloud bubble by bubble as each one completes, including what the agent says before a tool call, so a long turn is never silent. The agent knows it will be heard and writes in short, well-punctuated sentences. When the last bubble has played and the turn is over, the mic reopens for your answer.

Voice is not available in the VSCode sidebar (the webview blocks the microphone) or in the TUI.

![The Voice settings tab](/screenshots/voice.png)

## Choosing the engines

Open **Settings → Voice**. Presets fill the form for you; nothing is saved until you press **Save**:

- **Use built-in voice (recommended)**: both transcription and synthesis run inside caretaker, with no container and no account. Shown only where the built-in runtime can load.
- **Use local defaults**: a local [Speaches](https://github.com/speaches-ai/speaches) server on `http://127.0.0.1:8969/v1` for transcription, with the built-in engine for synthesis. Where the built-in runtime cannot load, Speaches does both.
- **Use Microsoft Edge voices**: natural Neural voices for synthesis through a local [openai-edge-tts](https://github.com/travisvn/openai-edge-tts) container, next to a transcription server. The container runs locally, but it sends the text to be spoken to Microsoft's online service, so every spoken reply leaves your machine.

Any OpenAI-compatible speech endpoint works too: set it and its key by hand. Keys are stored encrypted and never reach the browser: the web server proxies every request.

### The voices of your phone or browser

When you open Caretaker in a browser, or from your phone's Home Screen, **Voices of this device** lets you use what the browser already has, often better than a local engine:

- **Use this device's speech recognition** writes down what you say. The browser may send the audio to its maker: Google with Chrome, Apple on an iPhone.
- **Read answers with this device's voices** reads them aloud. Pick a voice and try it with **Listen to this voice**; the tab says when the chosen one is made online. An iPhone gives web pages only some of its voices, not Siri's.

Both are off until you turn them on, each device is turned on by itself, and a change counts at once. Next to the microphone you read who is listening or speaking, **this device** or **caretaker**. **Enable voice mode** must be on and saved, but no engine is needed. If you have set one, it takes over when the device's does not start, and a line above the message box says so: on some iPhones recognition is refused, or hears nothing after the first time. There, dictation takes one phrase for each tap on the mic.

The options appear only where the browser has these functions, so never in the desktop app. The pronunciation dictionary, speaking rate and playback buffer do not apply.

### Built-in engines

- **Synthesis**: Kyutai's Pocket TTS on ONNX. Pick a language (English, Italian, French, German, Spanish, Portuguese, Dutch) and press **Install**. caretaker downloads the ONNX runtime (about 47 MB on Linux x64, integrity-checked, no install scripts run) and the language model (about 170 MB, checksum-verified) into `~/.caretaker/voice/`. Every language offers the same eight voices. Speed has no effect on this engine.
- **Transcription**: OpenAI Whisper on the same runtime. Sizes **tiny** (about 98 MB), **base** (about 148 MB, recommended: a short turn comes back in under a second on a six-core desktop CPU) and **small** (about 327 MB, more accurate, about 2 s per turn).

They are verified on Linux. Where the runtime cannot load, the tab says so and the endpoint engines remain.

### Local containers, managed for you

When your endpoint points at your own machine (`127.0.0.1`, `localhost`, `[::1]`) and Docker is installed, the tab shows a **Local backend** block with **Start**, **Stop** and **Delete**. **Start** pulls the image (about 2 GB the first time for Speaches, with progress), runs it on the port of the endpoint you configured, waits for it, and installs the models you chose. Speaches does not download models on demand, so this step matters. **Stop** keeps the model cache. **Delete** removes the container but keeps the models, which helps when the container still uses the network settings of a network you have left. **Start automatically with caretaker** brings it up with the web server.

The endpoint is the source of truth: caretaker never picks its own port, so if the port is taken Docker says so and you change the endpoint. `docker-compose.voice.yml` in the repository does the same by hand, and caretaker adopts a container that is already running.

## Fine-tuning

- **Voice and language.** Pick a voice in the language you speak. Some models have one voice per language, others carry many voices that keep an English accent outside English.
- **Speaking rate** multiplies the pace (0.5–2).
- **Playback buffer** (default 500 ms) collects that much audio before speaking, and again if the stream runs dry. Raise it if speech stutters.
- **Pronunciation dictionary.** A per-language table of respellings applied before synthesis, whole words only. It fixes how English technical terms are read in another language. Only what is spoken changes, never the chat. **Listen** plays a sample with the values in the form, before you save.
