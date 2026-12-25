"""Generate clean, copyright-free public-domain WAV melody clips for sample music trivia questions."""
import math
import os
import struct
import wave

SAMPLE_RATE = 44100
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "uploads")

NOTE_FREQS = {
    "R": 0.0,
    "G3": 196.00, "A3": 220.00, "B3": 246.94,
    "C4": 261.63, "D4": 293.66, "Eb4": 311.13, "E4": 329.63, "F4": 349.23, "Fs4": 369.99,
    "G4": 392.00, "Ab4": 415.30, "A4": 440.00, "Bb4": 466.16, "B4": 493.88,
    "C5": 523.25, "D5": 587.33, "Ds5": 622.25, "Eb5": 622.25, "E5": 659.25, "F5": 698.46, "G5": 783.99,
}


def render_note(freq, duration, volume=0.45, waveform="warm"):
    n = int(SAMPLE_RATE * duration)
    samples = []
    attack = min(int(0.015 * SAMPLE_RATE), max(1, n // 5))
    release = min(int(0.06 * SAMPLE_RATE), max(1, n // 3))
    for i in range(n):
        t = i / SAMPLE_RATE
        if freq <= 0:
            samples.append(0.0)
            continue
        # Envelope with gentle piano-like decay
        if i < attack:
            env = i / attack
        elif i > n - release:
            env = (n - i) / release
        else:
            env = 1.0
        decay = math.exp(-t * 2.2) if waveform == "piano" else math.exp(-t * 1.1)
        if waveform == "piano":
            val = (
                0.65 * math.sin(2 * math.pi * freq * t)
                + 0.22 * math.sin(2 * math.pi * freq * 2 * t) * math.exp(-t * 3.5)
                + 0.10 * math.sin(2 * math.pi * freq * 3 * t) * math.exp(-t * 5.0)
            )
        elif waveform == "brass":
            val = (
                0.55 * math.sin(2 * math.pi * freq * t)
                + 0.28 * math.sin(2 * math.pi * freq * 2 * t)
                + 0.15 * math.sin(2 * math.pi * freq * 3 * t)
                + 0.06 * math.sin(2 * math.pi * freq * 4 * t)
            )
        else:
            val = (
                0.70 * math.sin(2 * math.pi * freq * t)
                + 0.20 * math.sin(2 * math.pi * freq * 2 * t)
                + 0.08 * math.sin(2 * math.pi * freq * 3 * t)
            )
        samples.append(val * env * decay * volume)
    return samples


def save_wav(filename, sequence, tempo_bpm=120, waveform="piano"):
    beat = 60.0 / tempo_bpm
    audio = []
    for note, beats in sequence:
        audio.extend(render_note(NOTE_FREQS[note], beats * beat, waveform=waveform))
    # Add short trailing tail
    audio.extend([0.0] * int(SAMPLE_RATE * 0.2))
    path = os.path.join(OUT_DIR, filename)
    with wave.open(path, "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for s in audio:
            clamped = max(-0.98, min(0.98, s))
            frames.extend(struct.pack("<h", int(clamped * 32767)))
        wf.writeframes(bytes(frames))
    print(f"Wrote {path} ({len(audio) / SAMPLE_RATE:.2f}s)")


def main():
    os.makedirs(OUT_DIR, exist_ok=True)

    # 1. Beethoven's Symphony No. 5 (opening fate motif)
    beethoven5 = [
        ("G4", 0.5), ("G4", 0.5), ("G4", 0.5), ("Eb4", 2.0), ("R", 0.5),
        ("F4", 0.5), ("F4", 0.5), ("F4", 0.5), ("D4", 2.2), ("R", 0.6),
        ("G4", 0.45), ("G4", 0.45), ("G4", 0.45), ("Eb4", 1.1),
        ("Ab4", 0.45), ("Ab4", 0.45), ("Ab4", 0.45), ("G4", 1.1),
        ("Eb5", 0.45), ("Eb5", 0.45), ("Eb5", 0.45), ("C5", 2.2),
    ]
    save_wav("sample-beethoven-5.wav", beethoven5, tempo_bpm=108, waveform="brass")

    # 2. Ode to Joy (Beethoven's Symphony No. 9)
    ode_to_joy = [
        ("E4", 1), ("E4", 1), ("F4", 1), ("G4", 1),
        ("G4", 1), ("F4", 1), ("E4", 1), ("D4", 1),
        ("C4", 1), ("C4", 1), ("D4", 1), ("E4", 1),
        ("E4", 1.5), ("D4", 0.5), ("D4", 2),
        ("E4", 1), ("E4", 1), ("F4", 1), ("G4", 1),
        ("G4", 1), ("F4", 1), ("E4", 1), ("D4", 1),
        ("C4", 1), ("C4", 1), ("D4", 1), ("E4", 1),
        ("D4", 1.5), ("C4", 0.5), ("C4", 2),
    ]
    save_wav("sample-ode-to-joy.wav", ode_to_joy, tempo_bpm=126, waveform="warm")

    # 3. Fur Elise opening motif (Beethoven)
    fur_elise = [
        ("E5", 0.5), ("Ds5", 0.5), ("E5", 0.5), ("Ds5", 0.5), ("E5", 0.5),
        ("B4", 0.5), ("D5", 0.5), ("C5", 0.5), ("A4", 1.5), ("R", 0.2),
        ("C4", 0.5), ("E4", 0.5), ("A4", 0.5), ("B4", 1.5), ("R", 0.2),
        ("E4", 0.5), ("Ab4", 0.5), ("B4", 0.5), ("C5", 1.5), ("R", 0.2),
        ("E4", 0.5), ("E5", 0.5), ("Ds5", 0.5), ("E5", 0.5), ("Ds5", 0.5),
        ("E5", 0.5), ("B4", 0.5), ("D5", 0.5), ("C5", 0.5), ("A4", 2.0),
    ]
    save_wav("sample-fur-elise.wav", fur_elise, tempo_bpm=120, waveform="piano")

    # 4. Twinkle Twinkle / Ah! vous dirai-je, maman (traditional)
    twinkle = [
        ("C4", 1), ("C4", 1), ("G4", 1), ("G4", 1), ("A4", 1), ("A4", 1), ("G4", 2),
        ("F4", 1), ("F4", 1), ("E4", 1), ("E4", 1), ("D4", 1), ("D4", 1), ("C4", 2),
    ]
    save_wav("sample-twinkle.wav", twinkle, tempo_bpm=124, waveform="piano")


if __name__ == "__main__":
    main()
