/** Values with a word or a fixed syntax beside them that tells what they are, in logs, files, chats and letters. */

import { isPersonName } from './names.ts';
import { isPlaceholderValue, type TextSpanMatch } from './shared.ts';
import { isCommonWord, isGivenName } from './word-lists.ts';

const CAP = "\\p{Lu}[\\p{L}\\p{M}]{0,30}(?:['’-]\\p{L}[\\p{L}\\p{M}]{0,30}){0,3}";
const PARTICLE = '(?:de la|van der|van den|de|del|da|dos|di|du|van|von|der|bin|ibn|al|el|la|le|y)';
/** Two to five words, each with a capital, except for words such as `de` and `van` */
const FULL_NAME = `${CAP}(?:[ ](?:${PARTICLE}[ ])?${CAP}){1,3}`;
const ANY_NAME = `${CAP}(?:[ ](?:${PARTICLE}[ ])?${CAP}){0,3}`;
const LOGIN = '[\\p{L}\\p{N}][\\p{L}\\p{N}._@\\\\-]{1,63}';
const DATE =
  '(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th|er|\\.)?[ ](?:de[ ])?\\p{L}{3,10}\\.?,?[ ](?:de[ ])?\\d{4}|\\p{Lu}\\p{L}{2,8}\\.?[ ]\\d{1,2}(?:st|nd|rd|th)?,?[ ]\\d{4})';
const END = '(?![\\p{L}\\p{N}_])';

/** Matches a word in lower case, with a capital, or in capitals. The `i` flag would also change `\p{Lu}`. */
const anyCase = (words: string): string =>
  words.split('|').flatMap((w) => [w, w[0]!.toUpperCase() + w.slice(1), w.toUpperCase()]).join('|');

interface Phrase {
  /** A cheap test for texts that cannot match */
  gate: RegExp;
  /** The value is the last group, at the end of the match */
  re: RegExp;
  label: string;
  reason: string;
  accept?: (value: string) => boolean;
  category?: TextSpanMatch['category'];
  /** The clue can be far from the value, as in a contact card */
  whole?: boolean;
}

const isLogin = (value: string): boolean =>
  !/^(?:root|admin|administrator|system|nobody|daemon|www-data|postgres|mysql|nginx|ubuntu|user|unknown|anonymous|null|none|n\/a|-)$/i.test(value) && !/^\d+$/.test(value);

function isWallet(value: string): boolean {
  return value.startsWith('0x') ? !/^0x(.)\1+$/.test(value) : /\d/.test(value) && /[a-z]/.test(value);
}

const PERSON_WORDS =
  'customer|client|patient|pt|tenant|caller|employee|cardholder|account holder|cliente|usuario|paciente|señor|señora|le client|la cliente|patiente|monsieur|madame|kunde|kundin|patientin|herr|frau|utente|signor|signora|клиент|клиентка|пользователь|пациент|пациентка|покупатель|абонент|insured|policyholder|claimant|passenger|guest|resident|welcome|called|emailed|husband|wife|spouse|son|daughter|mother|father|brother|sister|partner|assignee|reporter|author|reviewer|approver|driver|doctor|nurse|teacher|student|witness|landlord|lawyer|manager|technician|courier|sender|recipient|clienta|klient|klientka|müşteri|klant|kund|pelanggan|khách hàng|πελάτης|клієнт|this is|my name is|i am|name is|je m\'appelle|mi nombre es|ich heiße|ich bin|mein name ist|who';
const PERSON_CUE = anyCase(PERSON_WORDS);
/** One name is enough after these */
const RELATIVE_WORDS =
  'husband|wife|spouse|son|daughter|mother|father|brother|sister|uncle|aunt|grandma|grandpa|parents of|guardian|emergency contact|cashier|rider|passenger|patient|client|customer|caller|tenant|resident|candidate';
const RELATIVE_CUE = anyCase(RELATIVE_WORDS);

const US_STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';

/** A word that is not ordinary, with a mark or a number of an account name: `nadia_k`, `mdupont7` */
const isHandle = (value: string): boolean =>
  isLogin(value) && !/^\d|\.\w{2,4}$|^v\d/.test(value) && !value.split(/[._\d-]+/).filter((w) => w.length > 1).every(isCommonWord);

/** The \\n in `FAILED\\nstarting` is a line break, and `tbelling` in `CORP\\tbelling` is not. */
const isWindowsUser = (name: string): boolean =>
  isLogin(name) && !isCommonWord(name) && !(/^[nrt]/.test(name) && isCommonWord(name.slice(1)));

const PHRASE_RULES: Phrase[] = [
  // People in system formats
  { gate: /sudo/, re: new RegExp(`\\bsudo(?:\\[\\d+\\])?:[ ]{1,8}(${LOGIN})(?=[ ]:[ ])`, 'gu'), label: 'USER', reason: 'User who ran sudo detected', accept: isLogin },
  { gate: /[sd]user=/, re: new RegExp(`(?<![\\p{L}])[sd]user=(${FULL_NAME}|${LOGIN})(?=$|[ \\r\\n|])`, 'gmu'), label: 'USER', reason: 'User in a security event detected', accept: isLogin },
  { gate: /from .{1,64}@/i, re: new RegExp(`\\b(?:AS|TGS)-REQ(?:[ ]from)?[ ](${LOGIN})`, 'gu'), label: 'USER', reason: 'Kerberos user detected', accept: isLogin },
  { gate: /password changed for |\) for user /, re: new RegExp(`(?:\\bpassword changed for|\\bpam_\\w+\\([^()\\r\\n]{1,60}\\): [^\\r\\n]{1,60}? for user)[ ](${LOGIN})(?![\\p{L}\\d])`, 'gu'), label: 'USER', reason: 'User in a login message detected', accept: (v) => isLogin(v) && !isCommonWord(v) },
  { gate: /"auth" "/i, re: /(?<=\] )"auth" (?:"[^"\r\n]{1,64}" )?"([^"\r\n]{3,128})(?="[ \t]*\r?$)/gim, label: 'PASSWORD', reason: 'Password in a Redis command detected', category: 'credential' },
  { gate: /"auth" "/i, re: /(?<=\] )"auth" "([^"\r\n]{2,64})(?=" "[^"\r\n]{3,128}"[ \t]*\r?$)/gim, label: 'USER', reason: 'User in a Redis command detected', accept: (v) => v !== 'default' },
  { gate: /rcon \d/i, re: /\brcon \d{4,12} "([^"\r\n]{1,64})(?=")/gi, label: 'PASSWORD', reason: 'Password of a game server detected', category: 'credential' },
  { gate: /--from-literal/, re: /--from-literal[= ]["']?(?:user|username|login)=([^\s"']{2,64})/gi, label: 'USER', reason: 'User in a Kubernetes command detected' },
  { gate: /[?&]\w{3,8}name=/i, re: /(?<=[?&](?:first|last|given|family|full|sur)_?name=)([^&\s"'<>#;]{2,80})/gi, label: 'NAME', reason: 'Name in a link detected', accept: (v) => /\p{L}|%[C-F]/u.test(v) && !/^(?:true|false|null|undefined|asc|desc)$/i.test(v) },
  { gate: /\b(?:SWIFT|BIC)\b/, re: /\b(?:SWIFT|BIC)(?:[ /](?:BIC|code))?["']?[ ]?[:=]?[ ]?["']?([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)(?![A-Za-z0-9])/g, label: 'BANK_CODE', reason: 'Bank code detected' },
  { gate: /session [a-z0-9]{8,64} \w+ed/i, re: /\bsession (?=[a-z]*\d)(?=\d*[a-z])([a-z0-9]{8,64})(?= (?:opened|closed|started|expired|created|destroyed|terminated|invalidated|refreshed|rejected)\b)/gi, label: 'SESSION', reason: 'Session identifier detected' },
  { gate: /PSCredential/, re: /PSCredential\s?\(?\s?(?:-ArgumentList\s)?\(?["']([^"'\r\n$]{2,80})(?=["'])/g, label: 'USER', reason: 'User of a PowerShell credential detected' },
  { gate: /ConvertTo-SecureString/i, re: /ConvertTo-SecureString\s+(?:-String\s+)?["']([^"'\r\n$]{3,120})(?=["'])/gi, label: 'PASSWORD', reason: 'PowerShell password detected', category: 'credential' },
  { gate: /ssh-|ecdsa-/, re: /\b(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp\d{3})[ ]([A-Za-z0-9+/]{60,800}={0,2}(?:[ ][\w.+-]{1,40}@[\w.-]{1,60})?)/g, label: 'PUBLIC_KEY', reason: 'SSH public key detected' },
  { gate: /psk|passphrase/i, re: /\b(?:wpa_)?(?:psk|passphrase)\\*["']?[ ]?[:=][ ]?\\*["']([^"'\r\n\\]{4,128})(?=\\*["'])/gi, label: 'PASSWORD', reason: 'Wi-Fi password detected', category: 'credential' },
  { gate: /snmp/, re: /\bsnmp\w{2,10}[ ][^\r\n|;]{0,60}?-c[ ]?["']?([^\s"']{3,64})/g, label: 'CREDENTIAL', reason: 'SNMP community detected', category: 'credential', accept: (v) => !/^(?:public)$/i.test(v) },
  { gate: /\/u:|\/user:/i, re: /(?<=[ ])\/u(?:ser)?:["']?([^\s"']{2,64})/gi, label: 'USER', reason: 'User in a Windows command detected' },
  { gate: /\/p:/i, re: /(?<=[ ])\/p(?:ass)?:["']?([^\s"']{3,64})/gi, label: 'PASSWORD', reason: 'Password in a Windows command detected', category: 'credential' },
  { gate: /net use/i, re: /\bnet use (?:[a-z*]:?[ ])?\\{2,4}[^\s]{3,120}[ ]([^\s/][^\s]{2,64})(?=[ ]|$)/gim, label: 'PASSWORD', reason: 'Password in a Windows command detected', category: 'credential' },
  { gate: /UserName"=/i, re: /"(?:Default|Alt\w{0,12})UserName"="([^"\r\n]{2,64})(?=")/gi, label: 'USER', reason: 'User in a Windows registry export detected', accept: isLogin },
  { gate: /[?&](?:amp;)?(?:uid|user|customer|member|account)/i, re: /[?&](?:amp;)?(?:uid|(?:user|customer|member|account)_?id)=(\d{3,20})(?=$|[&#\s"'<>])/gim, label: 'USER', reason: 'User ID in a link detected' },
  { gate: /kimlik/i, re: /\bkimlik[ ]?(?:no|numarası|numarasi)?[ ]?[:=]?[ ]?(\d{11})(?!\d)/giu, label: 'NATIONAL_ID', reason: 'Turkish national ID detected' },
  { gate: /地址|住址|住所/, re: /(?:地址|住址|住所)[ ]?[:：=]?[ ]?([^\s，,。；;:："'<>{}]{2,40}[路街道巷号號楼樓室区區市県町丁目番地][^\s，,。；;:："'<>{}]{0,20})/gu, label: 'ADDRESS', reason: 'Address after its label detected' },
  { gate: /HOLDER/i, re: /\b(?:CARD[ _-]?)?HOLDER[ ]?[:=]?[ ]?([A-Z]{2,26}\/[A-Z]{2,26}(?:[ ][A-Z]\b)?)/g, label: 'NAME', reason: 'Cardholder name detected' },
  // Passwords given to command-line tools by a short option
  { gate: /\b(?:mongo|sqlcmd|bcp|zip|7z|keytool|jarsigner|sudo|mysql|maria)/i, re: /\b(?:mongo(?:sh|dump|restore|export|import)?\b[^\r\n|;]{0,200}?[ ]-p[ ]?|(?:sqlcmd|bcp|(?:un)?zip)\b[^\r\n|;]{0,200}?[ ]-P[ ]?|7z[ar]?\b[^\r\n|;]{0,200}?[ ]-p|(?:keytool|jarsigner)\b[^\r\n|;]{0,200}?[ ]-(?:store|key)pass[ ]|mysql(?:dump|admin)?\b[^\r\n|;]{0,200}?[ ]-p(?=['"]))["']?([^\s"'-][^\s"']{3,64})/g, label: 'PASSWORD', reason: 'Password in a command detected', category: 'credential' },
  { gate: /sudo/, re: /\becho[ ](?:-n[ ])?["']?([^\s"'|$]{4,64})["']?[ ]?(?=\|[ ]?sudo[ ]-\w{0,3}S)/g, label: 'PASSWORD', reason: 'Password piped to sudo detected', category: 'credential' },
  { gate: /sqlplus|smbclient|chpasswd/, re: /\b(?:sqlplus[ ](?:-\w+[ ])*[\w.$]{1,40}\/|smbclient\b[^\r\n|;]{0,160}?[ ]-U[ ]?["']?[\w.\\$-]{1,60}%|chpasswd[ ]?<<<[ ]?["']?[\w.-]{1,40}:)["']?([^\s"'@/][^\s"'@]{3,64})/g, label: 'PASSWORD', reason: 'Password in a command detected', category: 'credential' },
  { gate: /sess/i, re: /[;?&](?:amp;)?(?:j|php|asp|cf)?_?-?sess(?:ion)?_?-?(?:id|key|token)?=([\w.~%+-]{8,256})/gi, label: 'SESSION_ID', reason: 'Session ID in a link detected', category: 'credential', accept: (v) => /\d/.test(v) },
  { gate: /=\p{Lu}[^&\s]{0,40}(?:\+|%20)\p{Lu}/u, re: new RegExp(`[?&](?![\\w.-]*[nN]ame=)[\\w.-]{1,40}=(${CAP}(?:(?:\\+|%20)${CAP}){1,3})(?=$|[&#\\s"'])`, 'gmu'), label: 'NAME', reason: 'Name in a link detected', accept: (v) => isPersonName(v.replace(/\+|%20/g, ' ')) },
  { gate: /PNR|record locator/i, re: /\b(?:PNR|[Rr]ecord [Ll]ocator)(?:[ ]?[:#=][ ]?|[ ])([A-Z0-9]{6})(?![\w-])/g, label: 'BOOKING', reason: 'Airline booking code detected', accept: (v) => /[A-Z]/.test(v) && /\d/.test(v) },
  // Calendars and contacts
  { gate: /;CN=/i, re: /(?<!&(?:quot|amp|lt|gt|apos|#\d\d));CN=(?:"([^"\r\n]{2,80})(?=")|([^";:,\r\n]{2,80})(?=[;:,]))/gi, label: 'NAME', reason: 'Name in a calendar event detected' },
  { whole: true, gate: /VCARD/i, re: /^(?:N|FN|NICKNAME)(?:;[^:\r\n]{1,60})?:([^\r\n]{2,120})/gim, label: 'NAME', reason: 'Name in a contact card detected' },
  { whole: true, gate: /VCARD/i, re: /^ADR(?:;[^:\r\n]{1,60})?:;{0,3}([^\r\n]{4,160})/gim, label: 'ADDRESS', reason: 'Address in a contact card detected' },
  { whole: true, gate: /VCARD/i, re: /^BDAY(?:;[^:\r\n]{1,60})?:(\d[\d-]{5,12})/gim, label: 'DOB', reason: 'Birthday in a contact card detected' },
  // Fields with a name of their own
  { gate: /name/i, re: new RegExp(`(?:[dD]isplay|[fF]ull|[fF]irst|[lL]ast|[gG]iven|[fF]amily|[hH]older|[cC]ustomer|[cC]lient|[pP]atient|[uU]ser/|[eE]mployee)[_-]?[nN]ame\\\\*["']?(?:[ \\t]*[:=]>?[ \\t]*|[ \\t]+)\\\\*["'](${ANY_NAME})(?=\\\\*["'])`, 'gu'), label: 'NAME', reason: 'Name field detected' },
  { gate: /:[\w-]*(?:key|token|secret|password)/i, re: /(?<![\w:]):(?:[\w./]+\/)?[\w-]*(?:api-key|token|secret|password|passwd|private-key)\s+"([^"\r\n]{4,200})(?=")/gi, label: 'SECRET', reason: 'Secret in a keyword map detected', category: 'credential' },
  { gate: /hetu|codice|nif|curp|rut|bsn|cedula|personnummer/i, re: /\b(?:hetu|codice[ _]?fiscale|nif|curp|bsn|c[ée]dula|personnummer|rut)\\*["']?[ ]?[:=]?[ ]?\\*["']?((?=[A-Z0-9.+-]{0,20}\d{3})[A-Z0-9][A-Z0-9.+-]{6,18}[A-Z0-9])(?![\w-])/gi, label: 'SECRET', reason: 'National ID detected' },
  { gate: /<(?:th|dt|td|label|b|strong)/i, re: new RegExp(`<(?:th|dt|td|label|b|strong)[^>]{0,60}>\\s{0,4}(?:(?:[Ff]ull|[Cc]ustomer|[Cc]lient|[Pp]atient|[Cc]ontact|[Ff]irst|[Ll]ast)[ ])?[Nn]ame:?\\s{0,4}</\\w{1,6}>\\s{0,8}(?:<(?:td|dd|span)[^>]{0,60}>)?\\s{0,4}(${ANY_NAME})(?=\\s{0,4}<)`, 'gu'), label: 'NAME', reason: 'Name in a web page detected' },
  { gate: /\] => /, re: /^[ \t]*\[(?:street|address|address_?line_?\d|line\d|full_?name|first_?name|last_?name|name|surname|city)\] => (?!Array\b|Object\b)([^\r\n]{2,120}?)(?=[ \t]*\r?$)/gim, label: 'VALUE', reason: 'Personal field in a PHP dump detected' },
  { gate: /SHA256:/, re: /\bSHA256:([A-Za-z0-9+/]{43})(?![A-Za-z0-9+/])/g, label: 'FINGERPRINT', reason: 'SSH key fingerprint detected' },
  // Running text
  { gate: new RegExp(`(?:${PERSON_WORDS})[.:= ]`, 'i'), re: new RegExp(`(?<![\\p{L}\\p{N}_])(?:${PERSON_CUE})\\.?(?::?[ ]|=>[ ]?)(?:M\\.|Mme|Mr\\.?|Mrs\\.?)?[ ]?["'«]?(${FULL_NAME})${END}`, 'gu'), label: 'NAME', reason: 'Name in running text detected', accept: isPersonName },
  { gate: new RegExp(`(?:${RELATIVE_WORDS})[ ]`, 'i'), re: new RegExp(`(?<![\\p{L}])(?:${RELATIVE_CUE})[ ](${CAP}(?:[ ]\\p{Lu}\\.)?)${END}`, 'gu'), label: 'NAME', reason: 'Name in running text detected', accept: isPersonName },
  { gate: /(?:customer|client|patient|caller|tenant) \p{Ll}/u, re: /\b(?:customer|client|patient|caller|tenant)[ ](\p{Ll}[\p{L}'-]{1,20}[ ]\p{Ll}[\p{L}'-]{1,20})(?=[ ](?:called|says|said|reports|reported|asked|asks|wants|requested|emailed|complained|wrote|confirmed)\b)/gu, label: 'NAME', reason: 'Name in running text detected', accept: (v) => v.split(' ').every((w) => !isCommonWord(w)) },
  { gate: /العميل|المستخدم|السيد|السيدة|المريض|الزبون/, re: /(?:العميلة?|المستخدمة?|السيدة?|المريضة?|الزبون)[ ]?:?[ ](\p{Script=Arabic}{2,15}[ ]\p{Script=Arabic}{2,15})(?!\p{Script=Arabic})/gu, label: 'NAME', reason: 'Name in running text detected' },
  { gate: /@/, re: new RegExp(`(?<![\\p{L}\\p{N}_])(${FULL_NAME})(?=["'>,;|·•–—\\t( \\\\-]{1,6}(?:<<)?["']?[\\w.+-]{1,64}@[\\w-]{1,63}\\.)`, 'gu'), label: 'NAME', reason: 'Name before an email address detected', accept: isPersonName },
  { gate: /\d{17}[\dX]/, re: /(?<!\d)([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dX])(?![\dA-Za-z])/g, label: 'SECRET', reason: 'Chinese identity number detected' },
  { gate: /паспорт|СНИЛС|ИНН/i, re: /(?:паспорт|СНИЛС|ИНН)[ ]?(?:№|:)?[ ]?(\d[\d -]{7,16}\d)(?!\d)/gi, label: 'SECRET', reason: 'National ID in running text detected' },
  { gate: /policy|employee|member|insurance|certificate|loyalty|badge/i, re: /\b(?:policy|employee|member(?:ship)?|insurance|certificate|loyalty|badge)[ ]?(?:(?:is|id|no\.?|number|#)[ ]?(?:is|:|=)?[ ]?|(?=[A-Z]{2,4}-\d))((?=[A-Z0-9-]{0,12}\d{3})[A-Z0-9]{1,8}(?:-[A-Z0-9]{1,12}){0,3})(?![\w-])/gi, label: 'ID', reason: 'Personal account number in running text detected' },
  { gate: /salary| pay|expects|earns|wage|compensation|salaire|gehalt/i, re: /\b(?:salary|base pay|net pay|gross pay|expects|earns|wage|compensation|salaire|gehalt)\*?["']?[ ]?(?:(?:is|of|:|=|to)[ ]?)?["']?((?:[$€£]|[A-Z]{3}[ ])?\d[\d,. ]{2,12}\d(?:[ ]?(?:€|[A-Z]{3}\b))?)/gi, label: 'SALARY', reason: 'Salary detected' },
  { gate: /[A-Z]{2}\/[A-Z]{2}/, re: /(?<![\w/])((?:[A-Z]{2,20})\/[A-Z]{2,20}[ ]?(?:MRS|MR|MS|MISS|MSTR|DR))(?![\w/])/g, label: 'NAME', reason: 'Passenger name detected' },
  { gate: /\bto:/i, re: new RegExp(`(?:${anyCase('ship to|deliver to|bill to|sold to|shipped to')}):[ ]?([^\\r\\n;|"]{8,120}?(?:[A-Z]\\d[A-Z][ ]?\\d[A-Z]\\d|[A-Z]{2}[ ]\\d{5}(?:-\\d{4})?))(?![\\p{L}\\p{N}])`, 'gu'), label: 'ADDRESS', reason: 'Delivery address detected' },
  { gate: /born|birth|\bn[ée]e? |geb|nacid|nat[oa] |naissance|dob/i, re: new RegExp(`(?<![\\p{L}])(?:${anyCase('born on|born|date of birth is|date of birth|birth date|birthday is|birthday|dob|né le|née le|date de naissance|geboren am|geboren|geb.|geburtsdatum|nacido el|nacida el|fecha de nacimiento|nato il|nata il|data di nascita')})\\\\*["']?[ ]?[:=]?[ ]?\\\\*["']?(${DATE}|datetime\\.date(?:time)?\\([\\d, ]{8,24}\\))(?![\\p{L}\\p{N}_])`, 'gu'), label: 'DOB', reason: 'Date of birth in running text detected' },
  { gate: /\b(?:SIN|SSN|DNI|NIE|NINO|CPF|PESEL|passport|passeport)\b/i, re: /\b(?:SIN|SSN|DNI|NIE|NINO|CPF|PESEL|[Pp]assport|[Pp]asseport)(?:[ ](?:no\.?|number|num[ée]ro|n°|#))?[ ]?(?:is|:|=|est|es|ist)?[ ]?((?:[A-Z]{3}[ ])?[A-Z]{0,2}\d(?:[ .-]?\d){4,12}(?:-?[A-Z])?)(?![\p{L}\p{N}_])/gu, label: 'SECRET', reason: 'National ID in running text detected' },
  { gate: /\d{2,4}[ .-]\d{3}[ .-]\d{3}/, re: /\b(?:number(?:[ ]is)?|reach me (?:at|on)|call me (?:at|on)|text me (?:at|on)|call|text|from|tel[ée]fono|tel|phone|m[óo]vil|celular|portable|handy|desde el|llamó al)\.?:?[ ](\+?\d{2,4}[ .-]\d{3}[ .-]\d{3,4}(?:[ .-]\d{2,4})?)(?![\p{L}\p{N}_])/giu, label: 'PHONE', reason: 'Phone number in running text detected', category: 'phone' },
  { gate: /電話|携帯|电话|手机|전화|휴대폰/, re: /(?:電話番号|電話|携帯(?:電話)?|电话|手机(?:号码?)?|전화(?:번호)?|휴대폰)[ ]?[:：]?[ ]?(\+?\d{2,4}[- ]?\d{3,4}[- ]?\d{3,4})(?!\d)/g, label: 'PHONE', reason: 'Phone number detected', category: 'phone' },
  { gate: /名|이름|성명|고객/, re: /(?:お客様名|氏名|名前|顧客名|姓名|客户姓名|客户名称|이름|성명|고객명)[ ]?[:：=][ ]?([\p{Lo}ー]{1,8}(?:[ 　・][\p{Lo}ー]{1,8}(?![\p{Lo}]*[ ]?[:：]))?)/gu, label: 'NAME', reason: 'Name field detected' },
  { gate: /code|otp|passcode|pin/i, re: /\b(?:(?:verification|security|login|access|sign-?in|one-?time|confirmation|2fa|auth(?:entication)?)[ ](?:code|passcode|password|pin)|otp|passcode|your[ ](?:code|pin))[ ]?(?:is|:|=|was)[ ]?["']?(\d{3}[ -]?\d{3}|\d{4,8})(?!\d|\.\d)/gi, label: 'CODE', reason: 'One-time code detected', category: 'credential' },
  // Chats, mail and letters
  { gate: /\[?\d{1,2}[/.]\d{1,2}[/.]\d{2,4}, \d/, re: new RegExp(`^\\u200e?\\[?\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4},[ ]\\d{1,2}:\\d{2}(?::\\d{2})?(?:[ \\u202f][AaPp][Mm])?(?:\\]|[ ]-)[ ](${ANY_NAME}|\\+\\d[\\d ()-]{7,20})(?=:[ ])`, 'gmu'), label: 'NAME', reason: 'Sender in a chat detected' },
  { gate: /regards|sincerely|cheers|thanks|cordialement|gr[uü](?:ß|ss)e|saludos|atentamente|saluti/i, re: new RegExp(`(?:${anyCase('regards|sincerely|cheers|thanks|thank you|cordialement|cordially|grüße|grüßen|gruß|saludos|atentamente|saluti')})[,.!]?[ \\t]*\\r?\\n(?:[> \\t]*\\r?\\n)?[> \\t]*(${ANY_NAME})(?=[ \\t]*(?:\\r?\\n|$))`, 'gu'), label: 'NAME', reason: 'Name in a signature detected', accept: isPersonName },
  { gate: /\d:\d\d[ \t]*$/m, re: new RegExp(`^(${ANY_NAME})(?=[ \\t]{2,8}(?:\\d{1,2}:)?\\d{1,2}:\\d{2}[ \\t]*$)`, 'gmu'), label: 'NAME', reason: 'Speaker in a transcript detected', accept: isPersonName },
  // Names and values beside other clues
  { gate: /attendees|participants|present|invitees|members|assignees|reviewers|cc:/i, re: new RegExp(`(?<![\\p{L}\\p{N}_])(${ANY_NAME})(?=[ ]?(?:[,;(]|and[ ]|\\r?$|\\\\n))(?<=(?:${anyCase('attendees|participants|present|invitees|members|assignees|reviewers|cc')}):[^\\r\\n:]{0,240})`, 'gmu'), label: 'NAME', reason: 'Name in a list of people detected', accept: isPersonName },
  { gate: /joined|left|said|says|replied|wrote|commented|calling|signed|approved|called/, re: new RegExp(`(?<![\\p{L}\\p{N}_./-])(${FULL_NAME})(?=[ ](?:(?:has|is|was|just)[ ])?(?:joined|left|said|says|replied|wrote|commented|calling|signed|approved|called|requested|reported)(?![\\p{L}]))`, 'gu'), label: 'NAME', reason: 'Name in running text detected', accept: isPersonName },
  { gate: / \p{Lu}\. ?\p{Lu}/u, re: new RegExp(`\\b(?:by|from|to|for|with|and|cc|[Dd]river|[Nn]ame|[Ss]igned|[Ee]mployee|[Pp]ayee|[Cc]ustomer|[Pp]atient|[Cc]lient|[Hh]older):?[ ]((?:\\p{Lu}\\.[ ]?){1,3}\\p{Lu}[\\p{L}'’-]{2,24})${END}`, 'gu'), label: 'NAME', reason: 'Name with initials detected', accept: isPersonName },
  { gate: /h(?:i|ey|ello) |herr|frau|monsieur|madame|mme|señor|sra?\.|signor|estimad|cher|liebe|hallo|bonjour|hola|dear|mrs?\.|ms\.|mx\.|dr\.|sig\.|beste|geachte|kär|hej|szanown|pani? |car[oa] |gentile|prezad|olá|merhaba|sayın|ciao|salut|kjære/i, re: new RegExp(`(?<![\\p{L}\\p{N}_])(?:Herrn?|Frau|Monsieur|Madame|Mme|Señora?|Sra?\\.|Signora?|Estimad[oa]|Ch[eè]re?|Lieber?|Hi|Hey|Hello|Dear|Hallo|Bonjour|Hola|Sig\\.(?:ra|na)?|Beste|Geachte(?:[ ](?:heer|mevrouw))?|Kära?e?|Hej|Szanown[ya]|Pani?|Car[oa]|Gentile|Prezad[oa]|Olá|Merhaba|Sayın|Ciao|Salut|Kjære|Mrs?\\.|Ms\\.|Mx\\.|Dr\\.|Prof\\.)[ ](?!(?:Sig|Mrs?|Ms|Dr|Herrn?|Frau|Sra?)(?![\\p{L}]))(${ANY_NAME})(?=[,.;:!?)<"'\\\\ \\r\\n]|$)`, 'gmu'), label: 'NAME', reason: 'Name after a title or a greeting detected', accept: isPersonName },
  { gate: /様|さん|님|先生/, re: /(?<![\p{Lo}ー])([\p{Lo}ー]{1,6}(?:[ 　][\p{Lo}ー]{1,6})?)(?=」?[ ]?(?:様|さん|님|先生))/gu, label: 'NAME', reason: 'Name with a title detected', accept: (v) => !/[客皆各何同고객]/.test(v) },
  { gate: /[ऀ-ॿ฀-๿֐-׿]/, re: /(?:ग्राहक|नाम|रोगी|उपयोगकर्ता|ลูกค้า|ชื่อ|לקוח|שם)[ ]?[:：][ ]?([\p{L}\p{M}]{2,20}[ ][\p{L}\p{M}]{2,20})/gu, label: 'NAME', reason: 'Name field detected' },
  { gate: /\d{4}-\d\d-\d\d \d\d:/, re: /\((\p{Lu}[\p{L}\p{M} .'’-]{2,40}?)(?=[ ]{1,20}\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4}[ ]{1,8}\d{1,7}\))/gu, label: 'NAME', reason: 'Author of a line in git blame detected' },
  { gate: /binding parameter/, re: /binding parameter \[\d+\] as \[\w+\] - \[([^\]\r\n]{2,200})(?=\])/g, label: 'VALUE', reason: 'Personal value in an SQL parameter detected', accept: (v) => /\p{Lu}\p{Ll}|@|\p{Ll} \p{Ll}|^\d{4}-\d\d-\d\d$/u.test(v) },
  { gate: /Failing row contains|parameters: \$1/, re: /(?<=[(,'][ ]?)([^ ,()'][^,()'\r\n]{2,120})(?=[,)'])(?<=(?:Failing row contains \(|parameters: \$1)[^\r\n]{0,600})/g, label: 'VALUE', reason: 'Personal value in a database row detected', accept: (v) => /\p{Lu}\p{Ll}/u.test(v) && !/^(?:Failing|parameters)/.test(v) },
  // Forms sent between companies
  { gate: /NM1\*/, re: /(?<=NM1\*\w{2,3}\*1\*(?:[^*~\r\n]{0,60}\*)?)([^*~\r\n]{2,60})(?=[*~])/g, label: 'NAME', reason: 'Name in an EDI message detected' },
  { gate: /NM1\*/, re: /\*(?:MI|SY|34|24|II)\*([A-Z0-9-]{5,24})(?=[*~\r\n]|$)/gm, label: 'ID', reason: 'Member number in an EDI message detected' },
  { gate: /DMG\*/, re: /DMG\*D8\*(\d{8})(?!\d)/g, label: 'DOB', reason: 'Date of birth in an EDI message detected' },
  { gate: /N[34]\*/, re: /(?:^|[~\r\n])N[34]\*([^~\r\n]{4,120})/g, label: 'ADDRESS', reason: 'Address in an EDI message detected' },
  // Devices, accounts and handles
  { gate: /IMEI|IMSI|ICCID|MEID|MSISDN/i, re: /\b(?:IMEI|IMSI|ICCID|MEID|MSISDN)(?:SV|\d)?\\*["']?[ ]?(?:is|:|=|#)?[ ]?\\*["']?(\d[\d -]{8,20}\d)(?!\d)/gi, label: 'DEVICE_ID', reason: 'Number of a phone or SIM card detected' },
  { gate: /-(?:iphone|ipad|macbook|mbp|pixel|galaxy|laptop|pc|watch|airpods|imac)/i, re: /(?<![\p{L}\p{N}_./-])(\p{L}{3,20}(?:['’]?s)?(?:-\p{L}{2,20})?-(?:iphone|ipad|macbook|mbp|pixel|galaxy|laptop|pc|watch|airpods|imac)(?:-[\p{L}\p{N}]{1,8}){0,3})(?![\p{L}\p{N}_/])/giu, label: 'HOST', reason: 'Device named after a person detected', accept: (v) => { const w = v.split(/['’-]/)[0]!; return isGivenName(w) || (/s$/.test(w) && isGivenName(w.slice(0, -1))) || !isCommonWord(w); } },
  { gate: /(?:^|[\s(,;:"'>])@\p{Ll}/mu, re: /(?<=^|[\s(,;:"'>])@(\p{Ll}{2,20}[._]\p{Ll}{2,20})(?![\p{L}\p{N}_/(.]|[ \t]*\r?$)/gmu, label: 'USER', reason: 'Handle of a person detected', accept: (v) => v.split(/[._]/).every((w) => !isCommonWord(w) && !/^(?:pytest|functools|contextlib|dataclasses|mock|patch|wraps|numba|celery)$/.test(w)) },
  { gate: /@(?:ok|ybl|paytm|upi|ibl|axl|apl|\w{0,12}bank)/, re: /(?<![\w.+-])([\w.-]{2,40}@(?:ok(?:hdfcbank|icici|axis|sbi)|ybl|paytm|upi|ibl|axl|apl|\w{2,12}bank))(?![\w@-]|\.\w)/g, label: 'ACCOUNT', reason: 'UPI payment address detected' },
  { gate: /toyota|honda|ford|tesla|bmw|audi|nissan|hyundai|kia|mazda|volkswagen|vw|chevrolet|subaru|mercedes|volvo|skoda|renault|peugeot|fiat|lexus/i, re: /\b(?:toyota|honda|ford|tesla|bmw|audi|nissan|hyundai|kia|mazda|volkswagen|vw|chevrolet|subaru|mercedes|volvo|skoda|renault|peugeot|fiat|lexus)(?:[ ][\w-]{1,12}){0,2}[ ]?[·,(|–—-][ ]?((?=[A-Z0-9 -]{0,8}\d)(?=[A-Z0-9 -]{0,8}[A-Z])[A-Z0-9]{2,4}[ -]?[A-Z0-9]{2,5})(?![\w-])/gi, label: 'PLATE', reason: 'Licence plate after a car detected', accept: (v) => v === v.toUpperCase() },
  // Fields in other languages
  { gate: /adress|direcci|domicil|indirizz|endere|adres|anschrift|stra(?:ss|ß)e/i, re: /(?:^|[;,?&{(\t][ ]?|[ ]{2})["']?(?:adresse|direcci[óo]n|domicilio|indirizzo|endere[çc]o|adres|anschrift|stra(?:ss|ß)e|adress)["']?[ ]?[:=][ ]?["']?([^\r\n;|"'&]{5,120}?)(?=[ ]?(?:$|[\r\n;|"'&]|,[ ]?\p{L}+[:=]))/gimu, label: 'ADDRESS', reason: 'Address field detected', accept: (v) => /\d/.test(v) && /\p{L}{3}/u.test(v) && !/^0x|:\/\/|^\d+(?:\.\d+){3}|@/i.test(v) },
  { gate: /nom|nombre|apellid|vorname|nachname|naam|imi[ęe]|nazwisko/i, re: /(?:^|[;,?&{(\t][ ]?|[ ]{2})["']?(?:nom|pr[ée]nom|nom_famille|nombre|apellidos?|vorname|nachname|cognome|sobrenome|voornaam|achternaam|imi[ęe]|nazwisko)["']?[ ]?[:=][ ]?["']?(\p{Lu}[\p{L}\p{M} .'’-]{1,60}?)(?=[ ]?(?:$|[\r\n;|"&,]|'(?!\p{L})|[ ]\p{L}+[:=]))/gimu, label: 'NAME', reason: 'Name field detected' },
  { gate: /=>|where/, re: /\b(?:where|address|lives at|located at)(?:=>|:|=)[ ]?([^;|\r\n=]{4,80}\d{4,5}[^;|\r\n=]{2,40}?)(?=;|\||\r?$)/gm, label: 'ADDRESS', reason: 'Address field detected', accept: (v) => /\p{Lu}\p{Ll}{2}/u.test(v) && !/:\/\/|0x/.test(v) },
  // People in names of files, chats and database queries
  { gate: /(?:first|last|surname|forename|given|family)=/i, re: new RegExp(`\\b(?:first|last|surname|forename|given|family)=\\\\*["'](${ANY_NAME})(?=\\\\*["'])`, 'gu'), label: 'NAME', reason: 'Name field detected', accept: isPersonName },
  { gate: /NAME/, re: /NAME\\*["']?[ ]?[:=][ ]{0,8}\\*["']?(\p{Lu}[\p{Lu}'-]{1,24}[ ,]{1,3}\p{Lu}[\p{Lu}'-]{1,24})(?![\p{L}\p{N}_])/gu, label: 'NAME', reason: 'Name field detected', accept: (v) => v.split(/[ ,]+/).every((w) => !isCommonWord(w)) },
  { gate: /[A-Z]{3}, ?[A-Z]{3}/, re: /(?<=(?:^|[|;\t"'])[ ]?)(\p{Lu}[\p{Lu}'-]{2,24},[ ]?\p{Lu}[\p{Lu}'-]{2,24})(?=[ ]?(?:[|;\t"']|\r?$))/gmu, label: 'NAME', reason: 'Name in capitals detected', accept: (v) => v.split(/[ ,]+/).every((w) => !isCommonWord(w)) },
  { gate: / vs?\. /, re: new RegExp(`(?<![\\p{L}\\p{N}_])(${CAP})(?=[ ]vs?\\.[ ]\\p{Lu}\\p{Ll})`, 'gu'), label: 'NAME', reason: 'Party in a legal case detected', accept: isPersonName },
  { gate: / vs?\. /, re: new RegExp(`\\p{Ll}[ ]vs?\\.[ ](${CAP})${END}`, 'gu'), label: 'NAME', reason: 'Party in a legal case detected', accept: isPersonName },
  { gate: /like|name/i, re: /name["'`]?[ ](?:NOT[ ])?(?:I?LIKE|=|<>)[ ]*'%?([^'%\r\n]{2,60})(?=%?')/gi, label: 'NAME', reason: 'Name in a database query detected', accept: (v) => /\p{L}{2}/u.test(v) && !v.split(/\s+/).every(isCommonWord) },
  { gate: /from|sender|author|nick|handle|screen_name|usr|uname/i, re: /(?<![\p{L}\p{N}_])(?:from|sender|author|nick(?:name)?|handle|screen_name|usr|uname|usrname)\\*["']?[ ]?[:=][ ]?\\*["']?@?([\p{L}\d][\p{L}\d._-]{2,31})(?=\\*["']|[\s,;)}]|$)/gimu, label: 'USER', reason: 'Name of an account detected', accept: isHandle },
  { gate: /(?:user|username|account|login|principal) \\*["'<[]/i, re: /(?<![\p{L}\p{N}_-])(?:user|username|user name|account|login|principal)[ ]\\*["'<[]([\p{L}\d][\p{L}\d._+$-]{2,63})(?=\\*["'>\]])/giu, label: 'USER', reason: 'Name of an account detected', accept: (v) => isLogin(v) && !isCommonWord(v) },
  { gate: /^\[?\d{1,2}:\d\d(?::\d\d)?\]? </m, re: /^\[?\d{1,2}:\d\d(?::\d\d)?\]?[ ]<[@+~]?([^\s<>]{2,31})(?=>[ ])/gm, label: 'USER', reason: 'Sender in a chat detected', accept: (v) => !isCommonWord(v) },
  { gate: /#\d{4}/, re: /(?<![\w./#-])([a-z0-9_.]{2,32}#\d{4})(?!\d)/gi, label: 'USER', reason: 'Name of a chat account detected', accept: (v) => v.split(/[._#\d]+/).some(isGivenName) },
  { gate: /(?:authenticated|logged in|signed in|connected|impersonat\w{2,4}) as /i, re: /(?:authenticated|logged in|signed in|connected|impersonat\w{2,4})[ ]as[ ](?:user[ ])?\\*["']?([\p{L}\d][\p{L}\d._@\\-]{2,63})(?![\p{L}\d])/giu, label: 'USER', reason: 'Signed-in user detected', accept: (v) => isLogin(v) && !isCommonWord(v) },
  { gate: /maiden|first (?:pet|school|car)|pet'?s? name|best friend/i, re: /(?:maiden name|first (?:pet|school|car|job)|pet'?s? name|best friend)[^=:;\r\n]{0,16}?[ ]?(?:=|:|[ ]is)[ ]?["']?([\p{L}\d][^;,"'\r\n]{1,40}?)(?=[;,"'.]|\r?$)/gimu, label: 'SECRET', reason: 'Answer to a security question detected', category: 'credential' },
  { gate: /pasw|passwr|psw|contrase|mot de passe|has[lł]o|senha|парол|密码|パスワード|비밀번호|parola|wachtwoord|l[öo]senord|passord|kennwort|salasana/iu, re: /(?<![\p{L}])(?:paswor[dt]|passwrod|passwrd|pswd?|psw|contrase[ñn]a|mot de passe|has[lł]o|senha|пароль|密码|パスワード|비밀번호|parola|wachtwoord|l[öo]senord|passord|kennwort|salasana)\\*["']?(?:[ ]?[:=：][ ]?|[ ](?:is|es|est|ist|é|è|är)[ ])\\*["']?([^\s"'<>,;\\]{4,64})/giu, label: 'PASSWORD', reason: 'Password detected', category: 'credential' },
  // System accounts and password files
  { gate: /\$(?:apr1|1|2[abxy]|5|6|y|argon2\w{1,2}|scrypt|pbkdf2[\w-]*)\$/, re: /(?<![\w$])(\$(?:apr1|1|2[abxy]|5|6|y|argon2\w{1,2}|scrypt|pbkdf2[\w-]*)\$[\w./+=,$-]{12,200})/g, label: 'PASSWORD_HASH', reason: 'Password hash detected', category: 'credential' },
  { gate: /:x:\d|:[$!*]/, re: /^([a-z_][\w.-]{1,31})(?=:(?:x:\d+:\d+:|[!*]{1,2}:\d|\$[\w-]{1,12}\$))/gm, label: 'USER', reason: 'Account in a password file detected', accept: (v) => isLogin(v) && !isCommonWord(v) },
  { gate: /\b(?:STRAS|ORT0[12]|PSTLZ)=/, re: /\b(?:STRAS|ORT0[12]|PSTLZ)=["']?([\p{L}\d][^=;|"'\r\n]{1,60}?)(?=["']?(?:[ ]+[A-Z][A-Z\d_]{2,20}=|[;|,\r\n]|$))/gmu, label: 'ADDRESS', reason: 'Address in an SAP record detected' },
  { gate: /arn:aws/, re: /\barn:aws[\w-]{0,8}:(?:iam|sts):[\w-]*:\w*:(?:user|federated-user|assumed-role\/[\w+=,.@-]{1,64})\/([\w+=,.@-]{2,64})/g, label: 'USER', reason: 'AWS user detected' },
  { gate: /@\d{1,3}\.\d/, re: /(?<![\w.@/:-])([\w.-]{2,32})(?=@\d{1,3}(?:\.\d{1,3}){3}(?!\d))/g, label: 'USER', reason: 'User of a remote login detected', accept: isLogin },
  { gate: /\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d/, re: /(?<![\w./:-])([a-z][\w.-]{1,31})(?=\/\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}(?!\d))/gi, label: 'USER', reason: 'User of a VPN detected', accept: (v) => isLogin(v) && !isCommonWord(v) },
  { gate: /\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d/, re: /(?<=[\w-]\/)(\d{1,3}(?:\.\d{1,3}){3})(?=:\d{2,5}(?!\d))/g, label: 'IP', reason: 'IP address detected', category: 'ip_address' },
  { gate: /(?:DIRECT|PARENT|SIBLING)\/\d/, re: /(?:DIRECT|PARENT|SIBLING)(?:_HIT)?\/(\d{1,3}(?:\.\d{1,3}){3})(?![\w.])/g, label: 'IP', reason: 'IP address detected', category: 'ip_address' },
  { gate: /^[a-z_][\w.-]* +(?:pts|tty)/m, re: /^([a-z_][\w.-]{1,31})(?=[ ]+(?:pts\/|tty)\w{1,4}[ ])/gm, label: 'USER', reason: 'User in a login list detected', accept: isLogin },
  { gate: /^dn: /m, whole: true, re: /^(?:sn|cn|givenName|displayName|gecos|initials|uid|street|postalAddress|homePostalAddress|l): ([^\r\n]{2,100})/gm, label: 'NAME', reason: 'Person in a directory entry detected' },
  { gate: /[A-Z]\\{1,2}[a-z]/, re: /(?<![\w\\/:.-])([A-Z][A-Z0-9-]{1,14}\\{1,2}[a-z][\w.-]{2,30})(?![\w\\])/g, label: 'USER', reason: 'Windows account detected', accept: (v) => !/^(?:INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL|OK|FAILED|NT|BUILTIN)\\/.test(v) && isWindowsUser(v.split(/\\+/)[1]!) },
  { gate: / [A-Z][A-Z0-9-]{2,14}\\[a-z]/, re: /(?<=[ ])([A-Z][A-Z0-9-]{2,14}\\[a-z][\w.-]{3,30})(?=[ ]\S)/g, label: 'USER', reason: 'Windows account detected', accept: (v) => !/^(?:INFO|WARN|WARNING|ERROR|DEBUG|TRACE|FATAL|FAILED|BUILTIN|DONE|NOTE)\\/.test(v) && isLogin(v.split('\\')[1]!) },
  { gate: / by [a-z]/, re: /(?:sent|submitted|created|requested|approved|uploaded|modified|opened|closed|deleted|updated|started|owned|triggered|signed|printed|locked|assigned|reviewed)[ ]by[ ](?:user[ ])?([a-z][a-z0-9]{1,20}(?:[._][a-z0-9]{2,20})?)(?![\w./:(@-])/g, label: 'USER', reason: 'User in running text detected', accept: (v) => isLogin(v) && v.length > 4 && !v.split(/[._]/).some(isCommonWord) },
  { gate: / by [a-z]+[._][a-z]/, re: /[ ]by[ ]([a-z]{2,20}[._][a-z]{2,20})(?![\w./:(@-])/g, label: 'USER', reason: 'User in running text detected', accept: (v) => !v.split(/[._]/).some(isCommonWord) },
  { gate: /SIP\/|tel:|sip:/i, re: /(?:SIP\/[\w-]{1,40}\/|tel:|sips?:)(\+?\d{9,15})(?!\d)/gi, label: 'PHONE', reason: 'Number of a phone call detected', category: 'phone' },
  { gate: /sort ?code/i, re: /sort[ _-]?code\\*["']?[ ]?[:=]?[ ]?\\*["']?(\d\d[ -]?\d\d[ -]?\d\d)(?!\d)/gi, label: 'BANK_CODE', reason: 'Bank sort code detected' },
  { gate: /code\b[^.\n]{0,30}:/i, re: /\bcode\b[^.:\d\r\n]{0,30}:[ ](\d{3}[ -]\d{3})(?!\d)/gi, label: 'CODE', reason: 'One-time code detected', category: 'credential' },
  { gate: /(?<!\d)0[1-9]\d{1,3} \d/, re: /(?<![\w.,:/+-])(0[1-9]\d{3}[ ]\d{3}[ ]?\d{3}|0[1-9]\d\d[ ]\d{3}[ ]\d{4}|0[1-9]\d[ ]\d{4}[ ]\d{4})(?![\w-]|[.,:]\d|[ ]\d)/g, label: 'PHONE', reason: 'Phone number detected', category: 'phone' },
  { gate: /[A-Z]{2}\d\d ?[A-Z]{3}/, re: /(?<=\b(?:reg|registration|vehicle|plate|car|van|VRM)\b[^\r\n]{0,60})(?<![\w-])([A-Z]{2}\d\d[ ]?[A-Z]{3})(?![\w-])/gi, label: 'PLATE', reason: 'Licence plate detected', accept: (v) => v === v.toUpperCase() },
  { gate: /[—–-] ?\p{Lu}\p{Ll}+ \p{Lu}\./u, re: new RegExp(`(?:[—–]|[ ]-)[ ]?(${CAP}[ ]\\p{Lu}\\.)`, 'gu'), label: 'NAME', reason: 'Name in a signature detected', accept: (v) => !isCommonWord(v.split(' ')[0]!) },
  { gate: /\bA: \p{Lu}/u, re: new RegExp(`\\bA:[ ](${FULL_NAME})(?=[ ]*(?:\\r?$|["'<]))`, 'gmu'), label: 'NAME', reason: 'Name in an answer detected', accept: (v) => !isCommonWord(v.split(' ')[0]!) },
  { gate: /\p{Lu}\p{Ll}+ (?:came|says|said|told|asked|wrote|replied|feels|lives|denies|complained|disclosed)/u, re: new RegExp(`(?<![\\p{L}\\p{N}_./-])(${CAP})(?=[ ](?:came|says|said|told|asked|wrote|replied|feels|lives|denies|complained|disclosed)[ ])`, 'gu'), label: 'NAME', reason: 'Name in running text detected', accept: isPersonName },
  { gate: /\(.{0,80}, ?'\p{Lu}/u, re: new RegExp(`(?<=[(,][ ]?)'(${ANY_NAME})(?='[ ]?[,)])`, 'gu'), label: 'NAME', reason: 'Name in a list of values detected', accept: isPersonName },
  { gate: /, ?'19\d\d-/, re: /(?<=[(,][ ]?)'(19\d\d-[01]\d-[0-3]\d)(?='[ ]?[,)])/g, label: 'DOB', reason: 'Date of birth in a list of values detected' },
  // Numbers and places
  { gate: /[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}/, re: /(?<![A-Za-z0-9_-])([A-Z]{1,2}\d[A-Z\d]?[ ]\d(?!GB|TB|KB)[ABD-HJLNP-UW-Z]{2})(?![A-Za-z0-9_-])/g, label: 'POSTAL', reason: 'Postal code detected' },
  { gate: /[A-Z]\d[A-Z] \d[A-Z]\d/, re: /(?<![A-Za-z0-9_-])([ABCEGHJ-NPR-TVXY]\d[A-Z][ ]\d[A-Z]\d)(?![A-Za-z0-9_-])/g, label: 'POSTAL', reason: 'Postal code detected' },
  { gate: /[A-Z]{2} \d{5}/, re: new RegExp(`(?<![\\p{L}\\p{N}_])(${CAP}(?:[ ]${CAP}){0,2},?[ ](?:${US_STATES})[ ]\\d{5}(?:-\\d{4})?)(?![\\p{L}\\p{N}_-])`, 'gu'), label: 'ADDRESS', reason: 'City with a postal code detected' },
  { gate: /\d (?:\p{Lu}[\p{L}'’-]+ ){1,3}(?:Street|Road|Avenue|Lane|Crescent|Boulevard|Terrace)/u, re: /(?<![\p{L}\p{N}._/-])((?:(?:Apt|Apartment|Suite|Unit|Flat)\.?[ ]?#?\w{1,5},?[ ])?\d{1,5}[A-Za-z]?[ ](?:\p{Lu}[\p{L}'’-]+[ ]){1,3}(?:Street|Road|Avenue|Lane|Crescent|Boulevard|Terrace))(?![\p{L}\p{N}_])/gu, label: 'ADDRESS', reason: 'Street address detected' },
  { gate: /\b(?:ID|OLN|DLN|MRN|DL)\b/, re: /\b(?:ID|OLN|DLN|MRN|DL)(?:[ ]?[:#][ ]?|[ ])([A-Z]{1,3}\d{3,10}(?:-\d{2,6}){0,3}|\d{6,12})(?![\w-])/g, label: 'ID', reason: 'Number of a person detected' },
  { gate: /plate/i, re: /\b[Pp]late[ ]((?=[A-Z0-9 -]{0,8}\d)(?=[A-Z0-9 -]{0,8}[A-Z])[A-Z0-9]{2,4}[ -]?[A-Z0-9]{2,5})(?![\w-])/g, label: 'PLATE', reason: 'Licence plate detected' },
  { gate: /\bpt\b|patient/i, re: /(?<=\b(?:Pt|PT|[Pp]atient)\b[^\r\n]{0,60},[ ])(\d{1,3}[ ]?(?:[MF]|yo|y\/o|yrs?|years old)(?:[ ]?[MF])?)(?=[,. ])/g, label: 'AGE', reason: 'Age of a patient detected' },
  { gate: /τηλ|SĐT|ĐT|연락처|טלפון|โทร|тел|फ़ोन|هاتف|جوال|tlf|tfno|t[ée]l|telefon|handy|gsm|mob|cell/iu, re: /(?<![\p{L}])(?:τηλ|SĐT|ĐT|연락처|טלפון|โทร|тел(?:ефон)?|फ़ोन|هاتف|جوال|tlf|tfno|t[ée]l(?:[ée]phone)?|telefon|handy(?:nummer)?|gsm|mob(?:ile)?|cell(?:[ ]phone)?)\.?[ ]?[:：]?[ ]?(\+?\(?\d[\d ().-]{6,16}\d)(?!\d)/giu, label: 'PHONE', reason: 'Phone number detected', category: 'phone' },
  { gate: /phone|mobile/i, re: /(?:phone|mobile)\\*["']?\s?(?:[:=]>?|\.)\s?\\*["'](\+?\(?\d[\d ().-]{6,18}\d)(?=\\*["'])/gi, label: 'PHONE', reason: 'Phone field detected', category: 'phone' },
  { gate: /客户|顾客|用户|患者|病人|联系人/, re: /(?:客户|顾客|用户|患者|病人|联系人)[ ]?[:：]?[ ]?([王李张刘陈杨赵黄周吴徐孙胡朱高林何郭马罗梁宋郑谢韩唐冯于董萧程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔白崔康毛邱秦江史顾侯邵孟龙万段雷钱汤尹黎易常武乔贺赖龚文]\p{Script=Han}{1,2})(?=[ ，,、。；;(（]|\r?$)/gmu, label: 'NAME', reason: 'Name in running text detected' },
  // Places
  { gate: /lat|lng|lon/i, re: /(?<![\p{L}])(?:lat(?:itude)?|lng|lon(?:gitude)?)\\*["']?[ \t]*[:=][ \t]*\\*["']?(-?\d{1,3}\.\d{3,})(?!\d)/giu, label: 'LOCATION', reason: 'Coordinate detected' },
  { gate: /\d ?(?:deg|°)/, re: /(?<![\d.])(\d{1,2}[ ]?(?:deg|°)[ ]?\d{1,2}['′][ ]?\d{1,2}(?:\.\d+)?["″]?[ ]?[NS],?[ ]?\d{1,3}[ ]?(?:deg|°)[ ]?\d{1,2}['′][ ]?\d{1,2}(?:\.\d+)?["″]?[ ]?[EWO])(?![\p{L}])/gu, label: 'LOCATION', reason: 'GPS position detected' },
  { gate: /geo:|coordinates|[@=(\[ ]-?\d{1,2}\.\d{4,},/i, re: /(?:geo:|"coordinates"\s?:\s?\[|\b(?:location|coords?|position|gps|ll|q|center)["']?\s?[:=]\s?["'([]?|\/@)(-?\d{1,3}\.\d{4,},\s?-?\d{1,3}\.\d{4,})(?!\d)/gi, label: 'LOCATION', reason: 'GPS position detected' },
  // Money and documents
  { gate: /bc1|tb1|0x[0-9a-fA-F]{40}/, re: /(?<![\p{L}\p{N}_])((?:bc1|tb1)[ac-hj-np-z02-9]{20,71}|0x[0-9a-fA-F]{40})(?![\p{L}\p{N}_])/gu, label: 'WALLET', reason: 'Crypto wallet address detected', accept: isWallet },
  { gate: /mnemonic|seed|recovery/i, re: /\b(?:mnemonic|seed[ _-]?(?:phrase|words)|recovery[ _-]?(?:phrase|words)|seed)\\*["']?[ ]?(?:is|:|=)[ ]?\\*["']?((?:[a-z]{3,8}[ ,]+){11,23}[a-z]{3,8})(?![\p{L}])/giu, label: 'SEED_PHRASE', reason: 'Wallet recovery phrase detected', category: 'credential' },
  { gate: /<<|<\d/, re: /(?<![A-Z0-9<])((?:[PVIAC][A-Z<][A-Z]{3}[A-Z<]{25,39}|[A-Z0-9<]{9}\d[A-Z]{3}\d{7}[MFX<]\d{7}[A-Z0-9<]{2,16}))(?![A-Z0-9<])/g, label: 'PASSPORT', reason: 'Machine-readable travel document detected', accept: (v) => v.includes('<') },
  { gate: /plate|licen[cs]e|permis|f[uü]hrerschein|matr[ií]cula|immatriculation|kennzeichen/i, re: /\b(?:(?:licen[cs]e[ _-]?|number[ _-]?|registration[ _-]?)?plate(?:[ _-]?(?:no|number))?|driver'?s?[ _-]?licen[cs]e(?:[ _-]?(?:no|number))?|dl[ _-]?(?:no|number)|permis|kennzeichen|immatriculation|matr[ií]cula)\\*["']?[ ]?(?:is|:|=|#)[ ]?\\*["']?((?=[A-Z0-9 -]{0,16}\d)[A-Z0-9]{1,7}(?:[ -][A-Z0-9]{1,7}){0,3})(?![\p{L}\p{N}_])/giu, label: 'LICENCE', reason: 'Licence or plate number detected' },
];

const PHRASES = PHRASE_RULES.map((p) => ({ ...p, gate: new RegExp(p.gate.source, p.gate.flags + 'g') }));

/** Lines beside the one with the clue: a signature is up to two lines below its greeting. */
const LINES_AFTER = 3;
const MAX_LINE = 2000;

/** Parts of a long text, in whole lines, that have the clue. A rule with a rare clue then reads little of the text. */
function* partsWith(gate: RegExp, text: string, whole = false): Generator<[string, number]> {
  if (whole || text.length < 2000) {
    gate.lastIndex = 0;
    if (gate.test(text)) yield [text, 0];
    return;
  }
  let from = -1;
  let to = -1;
  gate.lastIndex = 0;
  for (let m = gate.exec(text); m; m = gate.exec(text)) {
    const start = text.lastIndexOf('\n', text.lastIndexOf('\n', m.index - 1) - 1) + 1;
    let end = m.index + m[0].length;
    for (let i = 0; i < LINES_AFTER && end < text.length; i++) {
      const newline = text.indexOf('\n', end);
      end = newline === -1 ? text.length : newline + 1;
    }
    if (end - start > MAX_LINE * (LINES_AFTER + 2)) {
      // Very long lines: read all of the text once.
      yield [text, 0];
      return;
    }
    if (start > to && to >= 0) {
      yield [text.slice(from, to), from];
      from = -1;
    }
    if (from < 0) from = start;
    to = end;
    // The part already covers the next lines, except the last ones, which need their own lines after them.
    const lastLine = text.lastIndexOf('\n', end - 2);
    gate.lastIndex = Math.max(m.index + Math.max(1, m[0].length), Math.min(end, lastLine + 1));
    if (gate.lastIndex >= text.length) break;
  }
  if (to >= 0) yield [text.slice(from, to), from];
}

export function scanPhrases(text: string, out: TextSpanMatch[]): void {
  for (const { gate, re, label, reason, accept, category, whole } of PHRASES) {
    for (const [part, offset] of partsWith(gate, text, whole)) for (const m of part.matchAll(re)) {
      const value = m[m.length - 1] ?? m[1];
      if (!value || isPlaceholderValue(value)) continue;
      const start = offset + m.index + m[0].length - value.length;
      if (accept && !accept(value)) continue;
      out.push({
        start, end: start + value.length, category: category ?? 'identifier',
        severity: category === 'credential' ? 'mask' : 'suggest', reason,
        matchValue: value, lookupKey: value, labelPrefix: label, userDefined: false,
      });
    }
  }
}

const PERSON_COLUMN_RE = /^(?:(?:full|first|last|given|family|customer|client|patient|employee|holder|contact|display|user|account|member)[ _-]?name|surname|applicant|patient|customer|employee|assignee|owner|nom|nombre|vorname|nachname)$/i;
const PERSON_TABLE_RE = /^(?:e-?mail|phone|mobile|tel|dob|birth|address|ssn|sin|password)/i;
const PRIVATE_COLUMNS: Array<[RegExp, string]> = [
  [/^(?:address|street|street address|home address)$/i, 'ADDRESS'],
  [/^(?:dob|birth ?date|date of birth|birthday)$/i, 'DOB'],
  [/^(?:postal ?code|post ?code|zip(?: ?code)?)$/i, 'POSTAL'],
  [/^(?:password|passwd|secret|token|api ?key)$/i, 'SECRET'],
];

interface Cell { value: string; start: number }

function splitCells(line: string, offset: number): Cell[] {
  const cells: Cell[] = [];
  let start = 0;
  for (const part of line.split('|')) {
    const value = part.trim();
    cells.push({ value, start: offset + start + (value ? part.indexOf(value) : 0) });
    start += part.length + 1;
  }
  return cells;
}

/** Tables drawn with `|`, as in Markdown, psql and the MySQL shell. The line under the header has dashes. */
export function scanPipeTables(text: string, out: TextSpanMatch[]): void {
  if (!text.includes('|') || !/^[ \t]*[|+]?[ \t]*:?-{2,}[-+|: \t]*\r?$/m.test(text)) return;
  let header: Cell[] | undefined;
  let labels: Array<string | undefined> | undefined;
  let offset = 0;
  for (const line of text.split('\n')) {
    const isRule = /^[ \t]*[|+]?[ \t]*:?-{2,}[-+|: \t]*\r?$/.test(line);
    if (isRule) {
      if (header && !labels) {
        const names = header.map((c) => c.value.replace(/[*`_]+/g, (s) => (s === '_' ? ' ' : '')).trim());
        const isPeople = names.some((n) => PERSON_TABLE_RE.test(n));
        labels = names.map((n) => PERSON_COLUMN_RE.test(n) || (isPeople && /^name$/i.test(n))
          ? 'NAME' : PRIVATE_COLUMNS.find(([re]) => re.test(n))?.[1]);
      }
    } else if (!line.includes('|')) {
      header = labels = undefined;
    } else {
      const cells = splitCells(line, offset);
      if (!labels) header = cells;
      else if (header && cells.length === header.length) {
        cells.forEach(({ value, start }, i) => {
          const label = labels![i];
          if (!label || !value || value.length > 160 || /^(?:null|n\/a|-|none)$/i.test(value) || isPlaceholderValue(value)) return;
          out.push({
            start, end: start + value.length, category: label === 'SECRET' ? 'credential' : 'identifier', severity: 'mask',
            reason: `Table column "${header![i]!.value}" detected`, matchValue: value, lookupKey: value, labelPrefix: label, userDefined: false,
          });
        });
      }
    }
    offset += line.length + 1;
  }
}
