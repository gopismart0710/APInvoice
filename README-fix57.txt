fix57 - Dhanam API key sent as x-api-key header (was Authorization: Bearer, rejected by Dhanam).
Changed: src/lib/dhanam.ts only. No database change.
Unzip, commit, push, then pull and rebuild the tinvoice container on the server.
