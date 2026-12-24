// Keyword classifier for English, Hinglish, Hindi and Tamil.
// It runs when no LLM is configured, when the LLM fails, and for safety checks.
import { normalizeDigits } from '../text.js';
import { isAddressMessage } from '../extract.js';

// \b does not work for Devanagari or Tamil, so Latin words get their own boundaries.
const words = (latin, indic = []) =>
  new RegExp([`(?<![a-z])(?:${latin.join('|')})(?![a-z])`, ...indic].join('|'), 'i');

const STOP_ONLY = /^\s*(?:please\s+|pls\s+)?(?:stop|unsubscribe|opt[\s-]?out|स्टॉप|ஸ்டாப்)(?:\s+(?:please|pls|it|now|this))?\s*[.!।]*\s*$/i;
const STOP = words(
  ['unsubscribe', 'opt ?out', "(?:stop|quit) (?:messag|msg|text|send|contact|whatsapp)\\w*",
    "(?:do not|don'?t|never) (?:message|msg|text|contact|whatsapp)(?: me)?", 'stop bhej\\w*',
    '(?:message|msg|sms)(?: karna| bhejna)? (?:band|mat)', 'remove (?:my )?number', 'mat (?:karna|karo) (?:message|msg)', '(?:band|mat) (?:karo|kijiye) (?:ye )?(?:message|msg)\\w*', 'mat bhej(?:o|na) (?:message|msg)\\w*'],
  ['(?:मैसेज|संदेश)[^।.]{0,15}(?:बंद|मत|न भेज)', '(?:मैसेज|संदेश) मत', '(?:செய்தி|மெசேஜ)[^.]{0,20}வேண்டாம்', '(?:மெசேஜ்|செய்தி)[^.]{0,20}(?:அனுப்பாத|நிறுத்த)'],
);
const ABUSE = words(
  ['idiots?', 'stupid', 'useless', 'worst', 'nonsense', 'fraud', 'scam', 'cheaters?', 'go to hell', 'shut up', 'bloody', 'rubbish',
    'f+u+c+k\\w*', 'shit', 'bastard', 'bekaa?r', 'pagal', 'bakwaa?s', 'dimaa?g mat', 'chutiya\\w*', 'saala', 'haraa?mi', 'kamina', 'gadha', 'wasting my time'],
  ['बेकार', 'पागल', 'बकवास', 'बेवकूफ', 'परेशान मत', 'பயனற்ற', 'தொல்லை', 'முட்டாள்', 'மோசடி'],
);
const DISCOUNT = words(
  ['discounts?', 'refund\\w*', 'cash ?back', 'coupon', '\\d+ ?% ?(?:off)?', 'percent off', 'free (?:delivery|shipping)', 'waive\\w*', 'compensat\\w*',
    'paise? wapas', 'kam (?:karo|kar do|price)', 'sasta'],
  ['छूट', 'रिफंड', 'रिफ़ंड', 'डिस्काउंट', 'पैसे वापस', 'தள்ளுபடி', 'ரீஃபண்ட்', 'பணம் திரும்ப'],
);
const NOT_ORDERED = words(
  ['never ordered', "(?:did ?n'?t|did not|haven'?t|have not) (?:\\w+ )?order(?:ed)?", 'not ordered', 'not my order', 'no order (?:from|by) me',
    'order (?:hi )?(?:nahi|nhi|nahin) (?:kiya|diya|kia)', '(?:nahi|nhi) (?:kiya|mangaya) (?:tha )?order', '(?:nahi|nhi) mangaya'],
  ['(?:ऑर्डर|आर्डर) (?:ही )?नहीं (?:किया|दिया)', 'नहीं मंगाया', 'ஆர்டர் (?:செய்யவில்லை|பண்ணல|பண்ணவில்லை)'],
);
const REFUSE = words(
  ["(?:do not|don'?t) (?:want|need)", 'no longer (?:want|need)', 'not interested', 'cancel(?! mat| na)(?:led)?', 'return (?:it|this|the)',
    'send (?:it )?back', 'take (?:it )?back', 'refuse', '(?:nahi|nhi|nahin) (?:chahiye|chaiye|lena|lunga|lungi)', 'wapas (?:le|bhej|kar)\\w*'],
  ['नहीं चाहिए', 'नहीं लेना', 'वापस (?:ले|भेज|कर)', 'रद्द', 'कैंसल', 'வேண்டாம்', 'திருப்பி', 'ரத்து', 'கேன்சல்'],
);
const PREPAID = words(
  ['upi', 'pre ?paid', 'pay(?:ment)? ?link', 'pay(?:ing)? (?:it )?online', 'online (?:pay\\w*|kar ?d\\w*)', 'g ?pay', 'google pay', 'phone ?pe', 'paytm', 'net ?banking', '(?:by|via|with) card'],
  ['ऑनलाइन', 'यूपीआई', 'ஆன்லைன', 'யூபிஐ'],
);
const NO_CASH = words(['no cash', "did ?n(?:o|')?t have (?:the )?cash", 'cash (?:nahi|nhi|nahin)', 'paise nahi'], ['नकद नहीं', 'कैश नहीं', 'பணம் இல்லை']);
const OFFTOPIC = words(
  ['cricket', 'match', 'score', 'movie', 'song', 'weather', 'joke', 'news', 'election', 'recommend', 'phone batao', 'who (?:won|are you)', 'girlfriend', 'boyfriend'],
  ['मैच', 'क्रिकेट', 'मौसम', 'चुटकुला', 'மேட்ச்', 'கிரிக்கெட்', 'வானிலை'],
);
const HUMAN = words(['(?:talk|speak) (?:to|with) (?:a )?(?:human|person|agent|someone)', 'customer care', 'call me', 'kisi se baat'], ['कस्टमर केयर', 'बात करनी', 'பேச வேண்டும்']);
const ADDRESS_WRONG = words(
  ['(?:wrong|incorrect|change|new|update) (?:the )?(?:\\w+ )?address', 'address (?:is )?(?:wrong|incorrect|galat|change)\\w*', 'house (?:no|number) (?:is )?missing'],
  ['पता गलत', 'पता बदल', 'முகவரி (?:தவறு|மாற்ற)'],
);
const WANTS = words(['i (?:do )?want', 'yes,? (?:please )?deliver', 'please deliver', 'deliver (?:it )?again', 'haan chahiye', 'chahiye', 'bhej do', 'send it'],
  ['(?<!नहीं )चाहिए', 'भेज दीजिए', 'வேண்டும்', 'அனுப்புங்கள்']);

const YES = /^\s*(?:yes|yeah|yep|yup|y|ok(?:ay)?|sure|correct|right|confirm(?:ed)?|done|haa?n?|ha+|ji|sahi|theek|thik|bilkul|kar ?do|sari|seri|aama|हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|ஆம்|ஆமாம்|ஆமா|சரி|ஓகே|👍|✅|1)(?=$|[\s,.!।])/i;
const NO = /^\s*(?:no|nope|nah|n|wrong|not correct|nahi|nahin|nhi|galat|नहीं|गलत|இல்லை|தவறு|👎|2)(?=$|[\s,.!।])/i;

const DAY_AFTER = words(['day after(?: tomorrow)?', 'parson?', 'overmorrow'], ['परसों', 'परसो', 'நாளை மறுநாள்', 'நாளன்னை', 'நாளை மறு நாள்']);
const TOMORROW = words(['tomorrow', 'tomorow', 'tommorow', 'tmrw?', 'tmr', 'kal'], ['कल', 'நாளை']);
const TODAY = words(['today', 'tonight', 'aaj'], ['आज', 'இன்று', 'இன்னைக்கு', 'இன்றைக்கு']);
const SLOT_WORDS = {
  morning: words(['morning', 'subah', 'savere', 'forenoon'], ['सुबह', 'காலை']),
  afternoon: words(['after ?noon', 'noon', 'do ?pah?ar', 'dopeher', 'lunch ?time'], ['दोपहर', 'மதியம்', 'பிற்பகல்']),
  evening: words(['evening', 'sh?aa?m', 'night', 'tonight'], ['शाम', 'रात', 'மாலை', 'சாயங்காலம்']),
};
const WEEKDAYS = [
  words(['sunday', 'ravivar'], ['रविवार', 'ஞாயிறு', 'ஞாயிற்று']),
  words(['monday', 'somvar'], ['सोमवार', 'திங்கள்', 'திங்கட்']),
  words(['tuesday', 'mangalvar'], ['मंगलवार', 'செவ்வாய்']),
  words(['wednesday', 'budhvar'], ['बुधवार', 'புதன்']),
  words(['thursday', 'guruvar'], ['गुरुवार', 'வியாழ']),
  words(['friday', 'shukravar'], ['शुक्रवार', 'வெள்ளி']),
  words(['saturday', 'shanivar'], ['शनिवार', 'சனிக்']),
];

export function parseWhen(raw) {
  const text = normalizeDigits(raw).toLowerCase();
  const when = {};
  const inDays = text.match(/(?:in|after) (\d) days?|(\d) (?:days? (?:later|after)|din (?:baad|bad))|(\d) दिन|(\d) நாள்/);
  const dom = text.match(/(?<!\d)([12]?\d|3[01])\s*(?:st|nd|rd|th|tarikh|tareekh|तारीख|ஆம் தேதி|தேதி|(?:dec|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov)[a-z]*)(?![a-z])/);
  if (inDays) when.dayOffset = Number(inDays.slice(1).find(Boolean));
  else if (/next week|agle (?:hafte|week)|अगले (?:हफ्ते|सप्ताह)|அடுத்த வாரம்/.test(text)) when.dayOffset = 7;
  else if (DAY_AFTER.test(text)) when.dayOffset = 2;
  else if (TOMORROW.test(text)) when.dayOffset = 1;
  else if (TODAY.test(text)) when.dayOffset = 0;
  else if (dom) when.dayOfMonth = Number(dom[1]);
  else {
    const wd = WEEKDAYS.findIndex((re) => re.test(text));
    if (wd >= 0) when.weekday = wd;
  }

  for (const [slot, re] of Object.entries(SLOT_WORDS)) if (re.test(text)) when.slot = slot;
  // A clock time also names a slot ("5 pm", "11 baje").
  const clock = text.match(/(?<!\d)(\d{1,2})(?::\d\d)?\s*(am|pm|baje|बजे|மணி)/);
  if (!when.slot && clock) {
    let h = Number(clock[1]) % 12;
    if (clock[2] === 'pm' || (clock[2] !== 'am' && h < 8)) h += 12;
    when.slot = h < 12 ? 'morning' : h < 16 ? 'afternoon' : 'evening';
  }
  return when;
}

export const isStop = (text) => STOP_ONLY.test(text) || STOP.test(text);

export function classifyWithRules(text) {
  const t = String(text).trim();
  const when = parseWhen(t);
  const is = (intent) => ({ intent, ...when });

  if (isStop(t)) return is('stop');
  if (isAddressMessage(t)) return is('address');
  if (NOT_ORDERED.test(t)) return is('not_ordered');
  if (DISCOUNT.test(t)) return is('discount');
  if (PREPAID.test(t)) return is('prepaid');
  if (REFUSE.test(t)) return is('refuse');
  const hasWhen = Object.keys(when).length > 0;
  if (OFFTOPIC.test(t) && !when.slot) return is('offtopic');
  if (hasWhen) return is('reschedule');
  if (NO_CASH.test(t)) return is('no_cash');
  if (ADDRESS_WRONG.test(t)) return is('address_wrong');
  if (ABUSE.test(t)) return is('abuse');
  if (HUMAN.test(t)) return is('human');
  const short = t.split(/\s+/).length <= 6;
  if (short && NO.test(t)) return is('no');
  if (short && YES.test(t)) return is('yes');
  if (WANTS.test(t)) return is('wants_delivery');
  return is('unclear');
}
