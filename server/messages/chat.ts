import { MAX_CHAT_LENGTH, type ChatRequest } from '../../shared/protocol.ts';
import type { ParsersOf } from './form.ts';

export const chatParsers: ParsersOf<ChatRequest> = {
  say: (m) => typeof m.code === 'string' && typeof m.text === 'string' && m.text.length <= MAX_CHAT_LENGTH ? { type: 'say', code: m.code, text: m.text } : null,
};
