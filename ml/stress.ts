import type { Snippet } from './snippets.ts';

// Fixed probes for field context, Unicode token boundaries and combining marks.
// The templates repeat. Use this to find regressions, never to estimate accuracy on real logs.
const names = [
  '王小明', '李明', '陈伟', '山田 太郎', '佐藤 花子', '박지민', '김은서', '小林', '張', 'Иван Петров', 'Наталья Орлова',
  'Андрей', 'Мария Власова', 'Марія Коваль', 'Αλέξανδρος', 'Ρέα Πάππα', 'علي حسن', 'ليلى',
  'أحمد زكي', 'سلمى حسن', 'גל כהן', 'נועם לוי', 'प्रिया सिंह', 'अमित', 'लता कुमारी', 'ธนาภรณ์',
  'ແສງດາວ', 'Renée', 'Zoë', 'André Dupont', 'Jakub Novák', 'Oğuz Yılmaz', 'Núria Solé', 'Júlia',
  'Mārtiņš', 'Álvaro', 'Amélie Martin', 'Nguyễn Văn An', '张 Wei', 'Amélie', '이서준', 'Ólafur',
  'Işıl', 'Μαρία', 'Müller', 'Müller', '山田・太郎', 'محمد أحمد', 'يوسف', 'Зоя', 'Əli', 'Márcia',
];
const nameFields = [
  'user', 'username', 'userName', 'givenName', 'firstName', 'family_name', 'customer',
  'customerName', 'displayName', 'full_name', 'member', 'recipient', 'last_name', 'contactName',
  'name', 'owner',
];

const messages = [
  '请求成功', '处理中', '保存失败', '更新完了', 'テスト中', '保存しました', 'Ошибка', 'Ошибка сети', 'Запрос отклонен',
  'Загрузка завершена', 'تم الحفظ', 'مهلة الطلب', 'تم إرسال الرسالة بنجاح', '完了', '건너뜀', '연결 실패',
  'τιμή', 'Μη έγκυρο', 'मूल्य', 'अमान्य', '完成しました', 'Échec de la connexion',
  'Mise à jour terminée', 'Déconnexion', 'Réessayer', 'Envío completado', 'Đang chờ', 'Öffnen',
  'Änderungen gespeichert', 'Süre doldu', 'Привет мир', '等待确认', '支付成功', '處理時間過長', 'सफल',
  'Σφάλμα φόρτωσης', 'הצלחה', '成功', 'تحديث', 'מספר ניסיונות', '処理時間', '网络错误',
  '❌ Error: résumé expiré', '🚀 Запуск', 'קובץ לא נמצא', 'แก้ไขแล้ว', 'échec', 'مغلق', 'červená',
  'über', 'Rückgabe', 'Dirección inválida', 'München', 'हैलो',
];
const ordinaryFields = [
  'title', 'message', 'productName', 'description', 'status', 'result', 'error', 'comment',
  'category', 'action', 'version', 'event', 'state', 'model', 'label', 'messageText', 'text',
  'note', 'type', 'response', 'msg', 'group',
];

export function stressSnippets(): Snippet[] {
  const snippets: Snippet[] = [];
  function addFields(keys: string[], values: string[], sensitive: boolean) {
    for (const key of keys) {
      for (const [i, value] of values.entries()) {
        const id = `${key}-${i + 1}`;
        const field = sensitive ? `«${value}»` : value;
        snippets.push({ name: `${id}.json`, text: JSON.stringify({ [key]: field }) });
        snippets.push({ name: `${id}-quoted.log`, text: `INFO ${key}=${JSON.stringify(field)} status=200` });
        if (!value.includes(' ')) {
          snippets.push({ name: `${id}.log`, text: `INFO ${key}=${field} status=200` });
        }
      }
    }
  }

  addFields(nameFields, names, true);
  addFields(ordinaryFields, messages, false);
  for (const [i, message] of messages.entries()) {
    snippets.push({ name: `message-${i + 1}.log`, text: `INFO ${message} duration=193ms` });
  }
  return snippets;
}

// Pair identical values with different parent objects. Each document is
// independent so propagation cannot give credit for an earlier detection.
export function contextSnippets(): Snippet[] {
  const values = [
    'Robin', 'Rose', 'Jade', 'Olive', 'Hunter', 'Sage', 'Marina', 'Luna', 'Sakura', 'Phoenix',
    'Clémentine', 'Renée', '夏', '真珠', 'あかり', '美雪', '桃', 'Ирис', 'Вера', 'Любовь',
    'زهرة', 'نور', 'Αθηνά', '봄', 'रवि',
  ];
  const people = [
    'customer', 'user', 'member', 'contact', 'recipient', 'patient', 'employee', 'owner', 'buyer',
    'author', 'person', 'students', 'passenger', 'account', 'users', 'customers', 'profile', 'applicant',
  ];
  const objects = [
    'product', 'service', 'project', 'item', 'category', 'color', 'store', 'package', 'theme',
    'collection', 'font', 'palette', 'module', 'brand', 'plan', 'plugin', 'event', 'products',
  ];
  return [...people, ...objects].flatMap((parent) =>
    values.map((value, i) => ({
      name: `${parent}-${i + 1}.json`,
      text: JSON.stringify({ [parent]: { name: people.includes(parent) ? `«${value}»` : value } }),
    })),
  );
}
