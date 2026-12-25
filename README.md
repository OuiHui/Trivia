# BuzzStage — Live Trivia & Phone Buzzer Studio

Host live trivia competitions between multiple teams where **anyone on any team can buzz in right from their phone** over local Wi-Fi. Supports **Classic Buzzer Rounds**, **Quiz Bowl** (pyramidal progressive clues, power `(*)` marks, neg penalties, 3-part bonuses), **Jeopardy-Style Boards** (with Daily Doubles), and effortless **Music, Film & Image Clips**.

## Quick Start

```bash
npm start
```

Open **`http://localhost:3000`** on your laptop. The terminal will also print your local Wi-Fi address (e.g., `http://192.168.1.42:3000/play`) so phones on the same Wi-Fi can join instantly by scanning the QR code shown on the **Host Console** or **Stage Display**.

## Four Views Included

| View | URL | Purpose |
| --- | --- | --- |
| **Launcher Hub** | `/` | Start a room, join as a player, view active rooms, see your Wi-Fi URL |
| **Host Console** | `/host` | Control questions, arm/lock/reset buzzers, judge answers (with undo), trigger media clips, run timers, manage teams |
| **Stage Display** | `/stage` | Projector / TV view showing the QR code, clues, Jeopardy board, live buzzer lock-in banner, synced media, and podium |
| **Player Buzzer** | `/play` | Mobile-first phone view to join/create a team and hit the giant buzzer |
| **Question & Media Studio** | `/studio` | Build/edit/import/export trivia packs, drag-and-drop music & film clips, trim start/end times, paste YouTube links |

## Sample Trivia Packs Included

1. **Quiz Bowl Sampler** — Progressive clues with `(*)` power marks, neg penalties, and 3-part bonuses (Literature, Science, History, Mythology, Fine Arts, Philosophy).
2. **Music & Audio Clips** — Includes 4 built-in public-domain melody WAV clips (`Beethoven's 5th`, `Ode to Joy`, `Für Elise`, `Twinkle/Mozart`) ready to play out of the box!
3. **Film & Cinema Night** — Movie trivia ready for video scenes or YouTube links.
4. **Grand Mixed Board** — 5×5 Jeopardy-style board with two hidden Daily Doubles (including an audio clue!).

## Easily Adding Music & Film Clips

Open **Question & Media Studio** (`/studio`), click **+ Add Question / Clip** (or **Edit** on any question):
- **Upload File**: Drag and drop `.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac`, `.mp4`, `.webm`, `.mov`, `.jpg`, `.png`, `.webp`, or `.gif` (up to 150 MB). Files are saved locally to `data/uploads/`.
- **YouTube / URL**: Paste any YouTube link or direct audio/video/image URL.
- **Clip Library**: Reuse any previously uploaded file.
- **Clip Trimmer**: Set exact `Start Time` and `End Time` in seconds (or click **Set Now** while playing the preview!).
- **Blind Audio Mode**: For film/music videos, hide the video on the Stage screen so teams guess from audio alone, then click **Reveal Video** from the Host Console!

## Host Keyboard Shortcuts

- `Space` — Open / Lock buzzers
- `C` — Mark Correct
- `P` — Mark Power (Quiz Bowl)
- `W` — Mark Wrong (locks out team or player & re-opens buzzers)
- `R` — Reveal / Hide Answer on Stage
- `L` — Reveal Next Progressive Clue (Quiz Bowl)
- `N` — Next Question
