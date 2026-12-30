// What the bot itself says in the chat, in the language chosen in Settings →
// General. With none chosen the server does not know the person's: English.

const en = {
  agentError: 'Agent error:',
  unsupported: "⚠️ I can only read text and images. I haven't passed that file to the agent.",
  tooLarge: '⚠️ That image is too large for me to fetch (20 MB limit).',
  downloadFailed: "⚠️ I couldn't download that image. Try sending it again.",
  overCapacity:
    "⚠️ That's more than I can take in one go. I've kept what came first and skipped the rest — send it again after my reply.",
  refused: '🛡️ Not run, because the supervisor did not approve it:',
  allowHere: 'To allow it, say so here.',
};

export type TelegramTexts = typeof en;

const it: TelegramTexts = {
  agentError: "Errore dell'agente:",
  unsupported: "⚠️ Leggo solo testo e immagini. Non ho passato quel file all'agente.",
  tooLarge: '⚠️ Questa immagine è troppo grande per me (il limite è 20 MB).',
  downloadFailed: '⚠️ Non sono riuscito a scaricare questa immagine. Prova a mandarla di nuovo.',
  overCapacity:
    '⚠️ È più di quanto riesca a prendere in una volta. Ho tenuto le prime cose e saltato il resto: rimandalo dopo la mia risposta.',
  refused: '🛡️ Non eseguito, perché il supervisore non ha approvato:',
  allowHere: 'Per permetterlo, scrivilo qui.',
};

export function telegramTexts(language: string | undefined): TelegramTexts {
  return language === 'it' ? it : en;
}
