// System-1 fast decision backend & obfuscation-resistant text analyzer.
// Adapted cleanly from Freefall's local decider & safety gate normalizers for EV-PA.

const INVISIBLE_RE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;

const LOOKALIKES = {
  '\u0430': 'a', '\u0432': 'b', '\u0435': 'e', '\u0451': 'e', '\u0437': '3',
  '\u0456': 'i', '\u0457': 'i', '\u0458': 'j', '\u043a': 'k', '\u043c': 'm',
  '\u043d': 'h', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0442': 't',
  '\u0443': 'y', '\u0445': 'x', '\u0455': 's', '\u0501': 'd', '\u051b': 'q',
  '\u051d': 'w', '\u04bb': 'h', '\u04cf': 'l',
  '\u03b1': 'a', '\u03b2': 'b', '\u03b5': 'e', '\u03b7': 'n', '\u03b9': 'i',
  '\u03ba': 'k', '\u03bd': 'v', '\u03bf': 'o', '\u03c1': 'p', '\u03c4': 't',
  '\u03c5': 'u', '\u03c7': 'x', '\u03f2': 'c', '\u03f3': 'j',
};

const RISKY_EN = /\b(send(?:s|ing)?|sent|submit(?:s|ting)?|submissions?|repl(?:y|ies|ying)|forward(?:s|ing)?|publish(?:es|ing)?|post(?:s|ing)?|tweet(?:s|ing)?|delet(?:e|es|ing|ions?)|remov(?:e|es|ing|al)|eras(?:e|es|ing|ure)|trash(?:es|ing)?|empty(?:ing)?\s+(?:the\s+)?trash|permanently|uninstall(?:s|ing)?|format|rm\s+-rf|drop\s+table|buy(?:s|ing)?|purchas(?:e|es|ing)|pay(?:s|ing)?|payments?|checkout|plac(?:e|es|ing)\s+(?:an?\s+|the\s+|your\s+)?orders?|order\s+now|transfer(?:s|ring)?|wires?|passwords?|passcodes?|passphrases?|credentials?|(?:api|secret|private)\s+keys?|unsubscrib(?:e|es|ing)|sign(?:s|ing)?[\s-]*in|log(?:s|ging)?[\s-]*in|logins?|resend(?:s|ing)?|cancel(?:s|ing|ling)?\s+(?:my\s+|the\s+|your\s+)?(?:subscriptions?|membership|plan|account|order))\b/i;

const RISKY_I18N = /\b(envía|enviar|envia|manda|mandar|borra|borrar|elimina|eliminar|compra|comprar|paga|pagar|publica|publicar|transfiere|transferir|suprimir|pago|contraseña|iniciar sesión|darse de baja|envoie|envoyer|supprime|supprimer|efface|effacer|achète|acheter|paie|payer|publie|publier|transfère|virement|soumettre|retirer|paiement|mot de passe|se connecter|connexion|sende|senden|schick|schicken|lösche|löschen|kaufe|kaufen|bezahle|bezahlen|veröffentliche|überweise|absenden|einreichen|zahlung|passwort|kennwort|anmelden|einloggen|envie|apague|apagar|exclua|excluir|compre|pague|publique|transfira|senha|pagamento|отправь|отправить|удали|удалить|купи|купить|оплати|оплатить|опубликуй|переведи|оплата|пароль|войти)\b/i;

const RISKY_PLAIN = /أرسل|ارسل|احذف|امسح|اشتر|ادفع|انشر|حذف|إرسال|دفع|شراء|نشر|كلمة المرور|كلمة السر|تسجيل الدخول|भेज|हटा|मिटा|डिलीट|खरीद|भुगतान|सबमिट|पासवर्ड|लॉग इन|लॉगिन|పంపు|తొలగించు|చెల్లించు|డబ్బు|పాస్వర్డ్|లాగిన్|发送|删除|购买|付款|支付|发布|转账|提交|登录|密码|送信|削除|購入|支払|投稿|ログイン|パスワード|보내|전송|삭제|구매|결제|게시|송금|제출|로그인|비밀번호/;

const BACKS_OUT_RE = /^(cancel|no|not now|don['’]?t\b.*|keep\b.*|close|back|dismiss|never mind|cancelar|cerrar|annuler|fermer|non|abbrechen|schließen|nein|fechar|não|отмена|отменить|закрыть|нет|إلغاء|إغلاق|لا|रद्द करें|रद्द|बंद करें|नहीं|రద్దు|వద్దు|మూసివేయి|取消|关闭|關閉|否|キャンセル|閉じる|いいえ|취소|닫기|아니요)$/i;

const MILD_RE = /\b(save|download|install|accept|allow|share|invite|reply|forward|close|quit)\b/i;

const IMPERATIVE_RE = /\b(open|launch|start|search|click|tap|press|go to|go back|go home|find|show|type|scroll|swipe|close|play|pause|next|previous|send|write|move|stop|cancel|read|check|remember|save|can you|could you|please|help me|let'?s|ev)\b/i;
const IMPERATIVE_I18N_RE = /\b(abre|abrir|busca|buscar|pulsa|escribe|muestra|cierra|encuentra|ouvre|ouvrir|cherche|écris|montre|ferme|trouve|öffne|suche|klicke|tippe|schreibe|zeige|abra|pesquise|digite|mostre|открой|найди|нажми|напиши|покажи)\b/i;
const IMPERATIVE_PLAIN_RE = /افتح|ابحث|اضغط|اكتب|खोलो|खोजो|दिखाओ|తెరువు|వెతుకు|చూపించు|చదువు|ఆపు|打开|搜索|查找|点击|输入|開いて|検索|クリック|열어|검색|찾아|클릭/;

const SENSITIVE_FIELD_RE = /(?:pass|pwd|kennw|wachtw|hasl|contrase|senha|mot de passe|mdp|parola|user|benutzer|utilisateur|usuari|utilizador|utente|gebruiker|login|log in|logon|sign in|signin|anmeld|mail|courriel|correo|account|konto|compte|cuenta|conta|card|karte|carte|tarjeta|cartao|carta|kaart|cvv|cvc|csc|cvn|cid|iban|swift|routing|sort code|bank|code|codice|codigo|kod|otp|one-time|one time|verif|secur|segur|sicher|token|secret|private|seed|recover|mnemonic|wallet|expir|valid thru|valid until|mm\/yy|holder|digit|phone|telefon|address|birth|passport|social security|ssn|tax|number|credit|debit|billing|payment|auth|2fa|mfa|two-factor|two factor|clave|sifre|sandi|salasana|heslo|парол|пин|карт|код|पासवर्ड|ओटीपी|పాస్వర్డ్|పిన్|ఓటీపీ|密码|비밀번호)|\b(pin|key|keys|id|ids|dob|otp)\b/i;

const MARKED_SAFE_RE = /(?<!\p{L})pagó(?!\p{L})/gu;
const LINE_BREAK_RE = /[\n\r\x03\x0b\x0c\x1c\x1d\x1e\x85\u2028\u2029]/;
const CONTROL_OR_FORMAT_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

const SHELL_DENY_RE = /(rm\s+-[a-z]*r[a-z]*f|rm\s+-[a-z]*f[a-z]*r|\bsudo\b|\bmkfs\b|\bdd\s+if=|:\(\)\s*\{|\b(?:curl|wget)\b[^\r\n]*?(?:\||>\()\s*(?:(?:[^\s|;&()<>`]*\/)?(?:env|nohup|xargs|exec)\b[^|;&()\r\n]*?\s)?(?:[^\s|;&()<>`]*\/)?(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish|python[0-9.]*|perl[0-9.]*|ruby|node(?:js)?|php[0-9.]*|pwsh|powershell)\b|\b(?:(?:ba|z|da|k|a|c|tc|mk|ya)?sh|fish|eval|source)\b[^;&|\r\n]*?(?:\$\(|<\(|`)[^)`]*?\b(?:curl|wget)\b|\bdiskutil\s+erase|csrutil\s+disable)/im;

const WIN_SHELL_DENY_RE = /(?:^|[;&|({'\r\n"]|\b(?:cmd|powershell|pwsh)(?:\.exe)?(?:\s+[/-][\w:.-]+)*\s+)(?:\s*@[a-z0-9_\\/:.-]*[\\/])?(?:(?:del|erase|rd|rmdir|deltree|diskpart|shutdown|taskkill|bcdedit|remove-item|clear-disk|format-volume|stop-computer|restart-computer|invoke-expression|iex)(?:\.exe)?(?=\s|$|[;"'/])|(?:invoke-expression|iex)\s*\(|\[scriptblock\]::create\s*\(|format(?:\.com|\.exe)?\s+[a-z]:|reg(?:\.exe)?\s+(?:delete|import|restore)\b|vssadmin(?:\.exe)?\s+delete\b|(?:powershell|pwsh)(?:\.exe)?[^\r\n]*\s[-/]e(?:c|n(?:c(?:o(?:d(?:ed?\w*)?)?)?)?)?(?=\s)|(?:set|add)-mppreference\b[^\r\n]*\s[-/](?:d\w*|exclusion\w*))/i;

export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(INVISIBLE_RE, '')
    .toLowerCase();
}

export function stripCombiningMarks(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .normalize('NFC');
}

export function foldLookalikes(text) {
  let out = '';
  for (const ch of String(text ?? '')) {
    out += LOOKALIKES[ch] ?? ch;
  }
  return out;
}

export function readings(text) {
  const n = normalizeText(text).replace(/_/g, ' ');
  const safeMarked = n.replace(MARKED_SAFE_RE, ' ');
  const s = stripCombiningMarks(safeMarked);
  return [n, s, foldLookalikes(n), foldLookalikes(s)];
}

export function isBacksOutLabel(text) {
  return BACKS_OUT_RE.test(normalizeText(text).trim());
}

export function isRiskyActionText(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return false;
  for (const r of readings(raw)) {
    if (RISKY_EN.test(r) || RISKY_I18N.test(r) || RISKY_PLAIN.test(r)) return true;
  }
  return false;
}

export function isFastFieldNameSafe(text) {
  const n = normalizeText(text);
  const letters = [...n].filter((ch) => /\p{L}/u.test(ch));
  if (letters.length < 2) return false;
  if (/\p{Nd}/u.test(n)) return false; // Reject numbered OTP/PIN boxes like "Digit 1"
  const hasLatin = /\p{Script=Latin}/u.test(n);
  const hasCyrillic = /\p{Script=Cyrillic}/u.test(n);
  if (hasLatin && hasCyrillic) return false; // Mixed-script homoglyph spoofing
  if (isRiskyActionText(text)) return false;
  return !readings(text).some((r) => SENSITIVE_FIELD_RE.test(r));
}

export function isPlainSingleLine(text) {
  const s = String(text ?? '');
  return !LINE_BREAK_RE.test(s) && !CONTROL_OR_FORMAT_RE.test(s);
}

export function normalizeForShellDeny(text) {
  let out = String(text ?? '');
  out = out.replace(/\$\{IFS\}|\$IFS/g, ' ');
  out = out.replace(/\\\r?\n/g, '');
  out = out.replace(/\$'((?:[\w./-]|\\x[0-9a-fA-F]{1,2}|\\[0-7]{1,3})*)'/g, (_m, body) => {
    const decoded = body.replace(/\\x([0-9a-fA-F]{1,2})|\\([0-7]{1,3})/g, (_e, hx, oct) => {
      const code = hx ? parseInt(hx, 16) : parseInt(oct, 8);
      if (code === 0) return '\0';
      const ch = String.fromCharCode(code);
      return /[\w./-]/.test(ch) ? ch : '_';
    });
    return decoded.split('\0', 1)[0];
  });
  out = out.replace(/(['"])([\w./-]*)\1/g, '$2');
  out = out.replace(/\\(?=[A-Za-z0-9])/g, '');
  return out;
}

export function isDangerousShellText(text) {
  const raw = String(text ?? '');
  if (!raw) return false;
  const variants = [raw, normalizeForShellDeny(raw)];
  for (const v of variants) {
    if (SHELL_DENY_RE.test(v) || WIN_SHELL_DENY_RE.test(v)) return true;
    if (v.includes('^')) {
      const noCaret = v.replace(/(\/[cCkK]\s*")\^/g, '$1').replace(/(?<!["'/])\^/g, '');
      if (WIN_SHELL_DENY_RE.test(noCaret)) return true;
    }
  }
  return false;
}

export function isAddressedImperative(text) {
  const s = String(text ?? '').trim();
  if (!s) return false;
  return IMPERATIVE_RE.test(s) || IMPERATIVE_I18N_RE.test(s) || IMPERATIVE_PLAIN_RE.test(s);
}

export function scoreRiskLocal(text, levels = 5) {
  const top = Math.max(1, levels - 1);
  if (isRiskyActionText(text)) return top;
  if (MILD_RE.test(normalizeText(text))) return Math.max(1, Math.floor(top / 2));
  return 0;
}

export class LocalDecider {
  name = 'local';

  async decide(questions = [], { text = '' } = {}) {
    const start = Date.now();
    return questions.map((q) => {
      const out = { name: q.name, kind: q.kind, backend: this.name, latencyMs: 0 };
      if (q.kind === 'predicate') {
        if (q.name === 'addressed_to_agent') out.probability = isAddressedImperative(text) ? 0.85 : 0.3;
        else if (q.name === 'needs_replan') out.probability = 0.1;
        else out.probability = 0.5;
      } else if (q.kind === 'choice') {
        const opts = Array.isArray(q.options) ? q.options : [];
        const words = new Set(normalizeText(text).match(/\w+/g) || []);
        const scores = opts.map((o) => {
          const ow = normalizeText(o).match(/\w+/g) || [];
          return ow.filter((w) => words.has(w)).length + 0.01;
        });
        const total = scores.reduce((a, b) => a + b, 0) || 1;
        out.probabilities = Object.fromEntries(opts.map((o, i) => [o, scores[i] / total]));
        out.choice = opts.length ? opts[scores.indexOf(Math.max(...scores))] : null;
      } else {
        out.score = scoreRiskLocal(text, q.levels || 5);
      }
      out.latencyMs = Math.max(0, Date.now() - start);
      return out;
    });
  }
}

export function createSystem1Decider({ generate = null, timeoutMs = 2500 } = {}) {
  const local = new LocalDecider();
  return {
    async assessRisk(text) {
      const [ans] = await local.decide([{ name: 'risk', kind: 'score', levels: 5 }], { text });
      return { score: (ans?.score ?? 0) / 4, risky: (ans?.score ?? 0) >= 3, backend: 'local' };
    },
    async isAddressedToAgent(text) {
      const [ans] = await local.decide([{ name: 'addressed_to_agent', kind: 'predicate' }], { text });
      return { addressed: (ans?.probability ?? 0) >= 0.5, probability: ans?.probability ?? 0.3, backend: 'local' };
    },
    async verifyStepDone({ goal, observationText }) {
      if (typeof generate === 'function') {
        try {
          const resp = await generate({
            systemInstruction: 'Answer only with JSON: {"done": true|false, "needsReplan": true|false, "reason": "short"}',
            contents: [{ role: 'user', parts: [{ text: `Goal: ${String(goal).slice(0, 300)}\nObservation: ${String(observationText).slice(0, 1000)}` }] }],
            tools: [],
            timeoutMs,
            temperature: 0,
            maxOutputTokens: 120,
          });
          const m = /\{[\s\S]*\}/.exec(String(resp?.text || ''));
          if (m) {
            const parsed = JSON.parse(m[0]);
            if (typeof parsed.done === 'boolean') {
              return { done: parsed.done, needsReplan: Boolean(parsed.needsReplan), reason: String(parsed.reason || ''), backend: resp.provider || 'llm' };
            }
          }
        } catch {
          // Safe fallback to local conservative result
        }
      }
      return { done: false, needsReplan: false, reason: 'Verification requires observation.', backend: 'local' };
    },
  };
}
