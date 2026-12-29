// =============================================================================
// projektrapport/speech
// -----------------------------------------------------------------------------
// Oplæsning med enhedens egen talesyntese (gratis, ingen server). Bruges efter
// hver optagelse til at læse op, hvad der mangler, så sælgeren kan svare uden
// at kigge på skærmen, fx i bilen.
//
// iPhone tillader kun oplæsning, der er startet af et tryk. Derfor "låses"
// talesyntesen op med en lydløs sætning, når sælgeren trykker på mikrofonen.
// =============================================================================

const PREF_KEY = "gl.pr.speak.v1";

export function speechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

export function speakEnabled(): boolean {
  return localStorage.getItem(PREF_KEY) !== "off";
}

export function setSpeakEnabled(on: boolean) {
  localStorage.setItem(PREF_KEY, on ? "on" : "off");
  if (!on) stopSpeaking();
}

function danishVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => v.lang?.toLowerCase() === "da-dk") ?? voices.find((v) => v.lang?.toLowerCase().startsWith("da"));
}

/** Kaldes i et tryk (mikrofon/stop), så iPhone senere tillader oplæsning. */
export function primeSpeech() {
  if (!speechSupported() || !speakEnabled()) return;
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    u.lang = "da-DK";
    window.speechSynthesis.speak(u);
  } catch {
    /* kun forberedelse */
  }
}

export function stopSpeaking() {
  if (speechSupported()) window.speechSynthesis.cancel();
}

export function speak(text: string) {
  if (!speechSupported() || !speakEnabled() || !text.trim()) return;
  // Oplæsning er en ekstra hjælp: den må aldrig få siden til at fejle.
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "da-DK";
    try {
      const voice = danishVoice();
      if (voice) u.voice = voice;
    } catch {
      /* brug standardstemmen for dansk */
    }
    u.rate = 1;
    synth.speak(u);
  } catch {
    /* ingen oplæsning på denne enhed */
  }
}
