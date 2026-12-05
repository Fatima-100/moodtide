export function getSpeechRecognitionCtor(win: any = typeof window !== 'undefined' ? window : undefined): any {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(win: any = typeof window !== 'undefined' ? window : undefined): boolean {
  return Boolean(getSpeechRecognitionCtor(win));
}
