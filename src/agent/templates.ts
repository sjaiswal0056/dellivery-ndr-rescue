import type { BrandConfig, DeliverySlot, Language, ReasonCode } from '../types.js';
import { formatReadableDate } from '../safety/guardrails.js';

export function slotLabel(slot: DeliverySlot, lang: Language): string {
  const map: Record<DeliverySlot, Record<Language, string>> = {
    morning: { en: 'morning (9 AM - 12 PM)', hinglish: 'subah (9 AM - 12 PM)', hi: 'सुबह (9 बजे - 12 बजे)', ta: 'காலை (9 - 12 மணி)' },
    afternoon: { en: 'afternoon (12 PM - 4 PM)', hinglish: 'dopahar (12 PM - 4 PM)', hi: 'दोपहर (12 बजे - 4 बजे)', ta: 'மதியம் (12 - 4 மணி)' },
    evening: { en: 'evening (4 PM - 8 PM)', hinglish: 'shaam (4 PM - 8 PM)', hi: 'शाम (4 बजे - 8 बजे)', ta: 'மாலை (4 - 8 மணி)' },
  };
  return map[slot][lang];
}

function greeting(name: string, brand: string, lang: Language, tone: BrandConfig['tone']): string {
  const n = name || 'Customer';
  if (tone === 'formal') {
    if (lang === 'hi') return `नमस्ते ${n} जी, मैं Dellivery से आपके ${brand} ऑर्डर के संबंध में संपर्क कर रहा हूँ।`;
    if (lang === 'ta') return `வணக்கம் ${n}, உங்கள் ${brand} ஆர்டர் குறித்து Dellivery சார்பில் தொடர்பு கொள்கிறோம்.`;
    if (lang === 'hinglish') return `Namaste ${n} ji, main Dellivery se aapke ${brand} order ke liye sampark kar raha hoon.`;
    return `Hello ${n}, this is Dellivery regarding your ${brand} order.`;
  }
  if (tone === 'concise') {
    if (lang === 'hi') return `नमस्ते ${n}, आपके ${brand} ऑर्डर की डिलीवरी अपूर्ण रही।`;
    if (lang === 'ta') return `வணக்கம் ${n}, உங்கள் ${brand} ஆர்டர் டெலிவரி ஆகவில்லை.`;
    if (lang === 'hinglish') return `Hi ${n}, aapka ${brand} order deliver nahi ho paaya.`;
    return `Hi ${n}, your ${brand} delivery attempt was unsuccessful.`;
  }
  if (lang === 'hi') return `नमस्ते ${n}! आपका ${brand} ऑर्डर आज डिलीवर नहीं हो पाया।`;
  if (lang === 'ta') return `வணக்கம் ${n}! உங்கள் ${brand} ஆர்டர் இன்று டெலிவரி ஆகவில்லை.`;
  if (lang === 'hinglish') return `Hi ${n}! Aapka ${brand} order aaj deliver nahi ho paaya.`;
  return `Hi ${n}! We couldn't complete your ${brand} delivery today.`;
}

export function buildOpeningMessage(params: {
  name: string;
  brand: string;
  awb: string;
  codAmount: number;
  itemsSummary: string;
  reasonCode: ReasonCode;
  courierRemark: string;
  lang: Language;
  brandConfig: BrandConfig;
}): string {
  const { name, brand, awb, codAmount, itemsSummary, reasonCode, courierRemark, lang, brandConfig } = params;
  const head = greeting(name, brand, lang, brandConfig.tone);
  const stopHint: Record<Language, string> = {
    en: 'Reply STOP anytime to opt out.',
    hinglish: 'Messages band karne ke liye STOP reply karein.',
    hi: 'संदेश बंद करने के लिए STOP लिखें।',
    ta: 'மெசேஜை நிறுத்த STOP என அனுப்பவும்.',
  };

  let body = '';
  switch (reasonCode) {
    case 'ADDRESS_ISSUE':
      if (lang === 'hi') {
        body = `ऑर्डर ${awb} (${itemsSummary}) के पते में समस्या थी (${courierRemark})। कृपया सही हाउस/फ्लैट नंबर, लैंडमार्क और 6 अंकों का पिनकोड साझा करें।`;
      } else if (lang === 'ta') {
        body = `ஆர்டர் ${awb} (${itemsSummary}) முகவரியில் சிக்கல் இருந்தது (${courierRemark}). தயவுசெய்து சரியான வீட்டு எண்/முகவரி, அடையாள இடம் (landmark) மற்றும் 6 இலக்க பின்கோடு அனுப்பவும்.`;
      } else if (lang === 'hinglish') {
        body = `Order ${awb} (${itemsSummary}) ke address mein problem thi (${courierRemark}). Please sahi house/flat no, landmark aur 6-digit pincode bhej dein.`;
      } else {
        body = `For order ${awb} (${itemsSummary}), there was an address issue (${courierRemark}). Please share your complete house/flat number, nearby landmark, and 6-digit pincode.`;
      }
      break;

    case 'COD_NOT_READY':
      if (lang === 'hi') {
        body = `ऑर्डर ${awb} (₹${codAmount} COD, ${itemsSummary}) के लिए नकद उपलब्ध नहीं था। क्या आप इसे प्रीपेड (ऑनलाइन भुगतान लिंक) में बदलना चाहेंगे, या दूसरा डिलीवरी स्लॉट (सुबह/दोपहर/शाम) चुनना चाहेंगे?`;
      } else if (lang === 'ta') {
        body = `ஆர்டர் ${awb} (₹${codAmount} COD, ${itemsSummary}) பெற பணம் தயாராக இல்லை எனத் தகவல். ஆன்லைன் (Prepaid) மூலம் செலுத்த விரும்புகிறீர்களா அல்லது வேறு டெலிவரி நேரம் (காலை/மதியம்/மாலை) வேண்டுமா?`;
      } else if (lang === 'hinglish') {
        body = `Order ${awb} (₹${codAmount} COD, ${itemsSummary}) ke liye cash ready nahi tha. Kya aap online payment (prepaid link) karna chahenge ya koi aur delivery date & slot (subah/dopahar/shaam) choose karein?`;
      } else {
        body = `For order ${awb} (₹${codAmount} COD, ${itemsSummary}), cash wasn't ready. Would you like to switch to prepaid (we'll send a payment link), or reschedule for another date and slot (morning/afternoon/evening)?`;
      }
      break;

    case 'CUSTOMER_REFUSED': {
      const notOrdered = /not ordered/i.test(courierRemark);
      if (lang === 'hi') {
        body = notOrdered
          ? `कूरियर के अनुसार आपने ऑर्डर ${awb} (${itemsSummary}) नहीं किया है। क्या आप वाकई इसे रद्द (वापस/RTO) करना चाहते हैं, या परिवार में किसी ने ऑर्डर किया था और आप डिलीवरी चाहते हैं?`
          : `ऑर्डर ${awb} (${itemsSummary}) दरवाज़े पर अस्वीकार कर दिया गया। क्या आप इसे फिर से डिलीवर करवाना चाहेंगे या वापस (RTO) करना चाहेंगे?`;
      } else if (lang === 'ta') {
        body = notOrdered
          ? `ஆர்டர் ${awb} (${itemsSummary}) நீங்கள் ஆர்டர் செய்யவில்லை எனத் தகவல். இதை ரத்து செய்து திருப்பி அனுப்ப (RTO) வேண்டுமா அல்லது வேறு நேரத்தில் டெலிவரி செய்யலாமா?`
          : `ஆர்டர் ${awb} (${itemsSummary}) டெலிவரி ஏற்கப்படவில்லை. இதை மீண்டும் டெலிவரி செய்ய வேண்டுமா அல்லது திருப்பி அனுப்ப வேண்டுமா?`;
      } else if (lang === 'hinglish') {
        body = notOrdered
          ? `Courier remark ke mutabik aapne order ${awb} (${itemsSummary}) nahi kiya tha. Kya aap ise cancel/return (RTO) karna chahte hain, ya kisi family member ne order kiya tha aur aap delivery chahte hain?`
          : `Order ${awb} (${itemsSummary}) door par refuse kiya gaya tha. Kya aap re-attempt chahte hain ya cancel/return (RTO) karein?`;
      } else {
        body = notOrdered
          ? `The courier noted that order ${awb} (${itemsSummary}) was "not ordered". Would you like us to confirm return (RTO), or did someone else at home place it and you'd like a re-attempt?`
          : `Order ${awb} (${itemsSummary}) was refused at the door. Would you like to schedule a re-attempt or confirm return (RTO)?`;
      }
      break;
    }

    case 'FUTURE_DELIVERY_REQUESTED':
      if (lang === 'hi') {
        body = `आपने ऑर्डर ${awb} (${itemsSummary}) बाद में डिलीवर करने को कहा था। कृपया आज से अगले 3 दिनों के अंदर (रविवार छोड़कर) कोई तारीख और स्लॉट (सुबह/दोपहर/शाम) बताएं।`;
      } else if (lang === 'ta') {
        body = `ஆர்டர் ${awb} (${itemsSummary}) பின்னர் டெலிவரி செய்யக் கேட்டிருந்தீர்கள். இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) உங்களுக்கு வசதியான நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) தெரிவிக்கவும்.`;
      } else if (lang === 'hinglish') {
        body = `Aapne order ${awb} (${itemsSummary}) baad mein deliver karne ko kaha tha. Please aaj se 3 din ke andar (Sunday chhodkar) date aur slot (subah/dopahar/shaam) bata dein.`;
      } else {
        body = `You asked to receive order ${awb} (${itemsSummary}) later. Please share a preferred date within the next 3 days (excluding Sunday) and slot (morning, afternoon, or evening).`;
      }
      break;

    default: // CUSTOMER_NOT_REACHABLE
      if (lang === 'hi') {
        body = `ऑर्डर ${awb} (${itemsSummary}, ₹${codAmount} COD) के लिए आपसे संपर्क नहीं हो पाया। क्या आपको यह ऑर्डर चाहिए? कृपया आज से 3 दिनों के अंदर (रविवार छोड़कर) अपनी पसंदीदा तारीख और स्लॉट (सुबह/दोपहर/शाम) बताएं।`;
      } else if (lang === 'ta') {
        body = `ஆர்டர் ${awb} (${itemsSummary}, ₹${codAmount} COD) தொடர்பு கொள்ள முடியவில்லை. இந்த ஆர்டர் வேண்டுமா? இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) தெரிவிக்கவும்.`;
      } else if (lang === 'hinglish') {
        body = `Order ${awb} (${itemsSummary}, ₹${codAmount} COD) ke liye aapse contact nahi ho paaya. Kya aapko yeh order chahiye? Please aaj se 3 din ke andar (Sunday chhodkar) apna preferred day aur slot (subah/dopahar/shaam) batayein.`;
      } else {
        body = `We couldn't reach you for order ${awb} (${itemsSummary}, ₹${codAmount} COD). Would you still like this delivery? Please share a convenient date within the next 3 days (excluding Sunday) and slot (morning, afternoon, or evening).`;
      }
      break;
  }

  const suffix = brandConfig.custom_greeting_suffix ? ` ${brandConfig.custom_greeting_suffix}` : '';
  return `${head} ${body}${suffix} ${stopHint[lang]}`;
}

export function buildConfirmReattempt(date: string, slot: DeliverySlot, shifted: boolean, lang: Language): string {
  const dLabel = formatReadableDate(date, lang);
  const sLabel = slotLabel(slot, lang);
  if (lang === 'hi') {
    const shift = shifted ? ' (रविवार को डिलीवरी बंद होती है, इसलिए अगला उपलब्ध दिन चुना गया है।)' : '';
    return `कृपया पुष्टि करें: हम आपकी डिलीवरी ${dLabel}, ${sLabel} के लिए रीशेड्यूल करें?${shift} कृपया "हाँ, सही है" या बदलाव बताएं।`;
  }
  if (lang === 'ta') {
    const shift = shifted ? ' (ஞாயிறு டெலிவரி இல்லை என்பதால் அடுத்த நாள் தேர்வு செய்யப்பட்டுள்ளது.)' : '';
    return `தயவுசெய்து உறுதிப்படுத்தவும்: உங்கள் டெலிவரியை ${dLabel}, ${sLabel} நேரத்திற்கு மீண்டும் திட்டமிடலாமா?${shift} "ஆம், சரி" அல்லது மாற்றம் தெரிவிக்கவும்.`;
  }
  if (lang === 'hinglish') {
    const shift = shifted ? ' (Sunday ko delivery nahi hoti, isliye next available day select kiya hai.)' : '';
    return `Please confirm karein: kya hum aapki delivery ${dLabel}, ${sLabel} ke liye reschedule karein?${shift} Reply "Haan sahi hai" ya change batayein.`;
  }
  const shift = shifted ? ' (Since deliveries are closed on Sunday, we moved it to the next available day.)' : '';
  return `Please confirm: should we reschedule your delivery to ${dLabel}, ${sLabel}?${shift} Reply "Yes, correct" to confirm or let us know any changes.`;
}

export function buildConfirmAddress(
  line1: string,
  landmark: string,
  city: string,
  pincode: string,
  lang: Language
): string {
  const lm = landmark || '-';
  if (lang === 'hi') {
    return `पिनकोड ${pincode} हमारे सर्विस एरिया में उपलब्ध है। कृपया नए पते की पुष्टि करें:\nपता: ${line1}\nलैंडमार्क: ${lm}\nशहर: ${city}, पिनकोड: ${pincode}\nक्या यह सही है? ("हाँ, सही है" लिखें)`;
  }
  if (lang === 'ta') {
    return `பின்கோடு ${pincode} எங்கள் சேவைப் பகுதியில் உள்ளது. புதிய முகவரியை உறுதிப்படுத்தவும்:\nமுகவரி: ${line1}\nஅடையாளம்: ${lm}\nநகரம்: ${city}, பின்கோடு: ${pincode}\nஇது சரியா? ("ஆம், சரி" என அனுப்பவும்)`;
  }
  if (lang === 'hinglish') {
    return `Pincode ${pincode} serviceable hai! Please updated address confirm karein:\nAddress: ${line1}\nLandmark: ${lm}\nCity: ${city}, Pincode: ${pincode}\nKya yeh sahi hai? ("Haan sahi hai" reply karein)`;
  }
  return `Great, pincode ${pincode} is serviceable! Please confirm your updated address:\nAddress: ${line1}\nLandmark: ${lm}\nCity: ${city}, Pincode: ${pincode}\nIs this correct? (Reply "Yes, correct")`;
}

export function buildConfirmPrepaid(codAmount: number, lang: Language): string {
  if (lang === 'hi') {
    return `कृपया पुष्टि करें: क्या हम आपके ₹${codAmount} के COD ऑर्डर को प्रीपेड (ऑनलाइन भुगतान लिंक) में बदल दें? ("हाँ, सही है" लिखें)`;
  }
  if (lang === 'ta') {
    return `தயவுசெய்து உறுதிப்படுத்தவும்: உங்கள் ₹${codAmount} COD ஆர்டரை ஆன்லைன் (Prepaid) கட்டணமாக மாற்றலாமா? ("ஆம், சரி" என அனுப்பவும்)`;
  }
  if (lang === 'hinglish') {
    return `Please confirm karein: kya hum aapke ₹${codAmount} ke COD order ko prepaid mein switch kar dein? Payment link SMS/WhatsApp par aayega. ("Haan sahi hai" reply karein)`;
  }
  return `Please confirm: would you like us to switch your ₹${codAmount} COD order to prepaid? We'll send the payment link directly once confirmed. (Reply "Yes, correct")`;
}

export function buildConfirmRto(lang: Language): string {
  if (lang === 'hi') {
    return 'मैं समझ गया। कृपया पुष्टि करें: क्या हम इस ऑर्डर को रद्द कर विक्रेता को वापस (RTO) कर दें? ("हाँ, सही है" लिखें)';
  }
  if (lang === 'ta') {
    return 'புரிந்தது. தயவுசெய்து உறுதிப்படுத்தவும்: இந்த ஆர்டரை ரத்து செய்து திருப்பி அனுப்ப (RTO) வேண்டுமா? ("ஆம், சரி" என அனுப்பவும்)';
  }
  if (lang === 'hinglish') {
    return 'Samajh gaya. Please confirm karein: kya hum is order ko cancel karke return (RTO) mark kar dein? ("Haan sahi hai" reply karein)';
  }
  return 'Understood. Please confirm: should we cancel this order and mark it for return to origin (RTO)? (Reply "Yes, correct")';
}

export function buildFinalSuccess(
  action: 'reattempt' | 'address_update' | 'prepaid' | 'rto',
  details: { date?: string; slot?: DeliverySlot; pincode?: string; awb: string },
  lang: Language
): string {
  if (action === 'reattempt') {
    const dLabel = details.date ? formatReadableDate(details.date, lang) : '';
    const sLabel = details.slot ? slotLabel(details.slot, lang) : '';
    if (lang === 'hi') return `धन्यवाद! आपका ऑर्डर ${details.awb} ${dLabel}, ${sLabel} के लिए रीशेड्यूल कर दिया गया है।`;
    if (lang === 'ta') return `நன்றி! உங்கள் ஆர்டர் ${details.awb} ${dLabel}, ${sLabel} நேரத்திற்கு மீண்டும் திட்டமிடப்பட்டுள்ளது.`;
    if (lang === 'hinglish') return `Done! Aapka order ${details.awb} ${dLabel}, ${sLabel} ke liye reschedule kar diya gaya hai. Shukriya!`;
    return `Confirmed! Your delivery for order ${details.awb} has been rescheduled to ${dLabel}, ${sLabel}. Thank you!`;
  }
  if (action === 'address_update') {
    if (lang === 'hi') return `धन्यवाद! ऑर्डर ${details.awb} का नया पता (पिनकोड ${details.pincode}) सिस्टम में अपडेट कर दिया गया है।`;
    if (lang === 'ta') return `நன்றி! ஆர்டர் ${details.awb} புதிய முகவரி (பின்கோடு ${details.pincode}) புதுப்பிக்கப்பட்டுள்ளது.`;
    if (lang === 'hinglish') return `Done! Order ${details.awb} ka address (pincode ${details.pincode}) update ho gaya hai. Next delivery run mein courier ko dikhega.`;
    return `Confirmed! Your updated address (pincode ${details.pincode}) for order ${details.awb} has been saved for the next delivery run.`;
  }
  if (action === 'prepaid') {
    if (lang === 'hi') return `धन्यवाद! ऑर्डर ${details.awb} को प्रीपेड में बदल दिया गया है। भुगतान लिंक शीघ्र ही भेजा जाएगा।`;
    if (lang === 'ta') return `நன்றி! ஆர்டர் ${details.awb} ஆன்லைன் (Prepaid) என மாற்றப்பட்டுள்ளது. கட்டண இணைப்பு விரைவில் வரும்.`;
    if (lang === 'hinglish') return `Done! Order ${details.awb} prepaid mein switch ho gaya hai. Payment link aapko jald hi mil jayega.`;
    return `Confirmed! Order ${details.awb} has been switched to prepaid. You'll receive the payment link shortly from Dellivery.`;
  }
  if (lang === 'hi') return `धन्यवाद! ऑर्डर ${details.awb} को वापसी (RTO) के लिए दर्ज कर दिया गया है। अब इस पर दोबारा डिलीवरी प्रयास नहीं होगा।`;
  if (lang === 'ta') return `நன்றி! ஆர்டர் ${details.awb} திருப்பி அனுப்ப (RTO) பதிவு செய்யப்பட்டுள்ளது.`;
  if (lang === 'hinglish') return `Done! Order ${details.awb} return (RTO) ke liye mark kar diya gaya hai. Ab koi delivery attempt nahi hoga.`;
  return `Confirmed! Order ${details.awb} has been marked for return to origin (RTO). No further delivery attempts will be made.`;
}

export function buildPincodeRejected(pincode: string, reason: string | undefined, lang: Language): string {
  const why = reason || 'not serviceable';
  if (lang === 'hi') {
    return `माफ़ कीजिए, पिनकोड "${pincode}" मान्य या सेवा योग्य नहीं है (${why})। कृपया सही 6 अंकों का पिनकोड भेजें।`;
  }
  if (lang === 'ta') {
    return `மன்னிக்கவும், பின்கோடு "${pincode}" தவறானது அல்லது சேவைப் பகுதியில் இல்லை (${why}). தயவுசெய்து சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`;
  }
  if (lang === 'hinglish') {
    return `Sorry, pincode "${pincode}" invalid ya serviceable nahi hai (${why}). Please sahi 6-digit pincode bhej dein.`;
  }
  return `Sorry, pincode "${pincode}" is invalid or currently unserviceable (${why}). Please share a valid 6-digit serviceable pincode.`;
}

export function buildAskMissingAddress(missing: string[], lang: Language): string {
  if (lang === 'hi') {
    return `कृपया पता पूरा करने के लिए ये जानकारी भेजें: ${missing.join(', ')} (उदाहरण: Flat 302, ABC Apartments, SBI ATM के पास, 560038)।`;
  }
  if (lang === 'ta') {
    return `முகவரியை புதுப்பிக்க தயவுசெய்து இந்த விவரங்களை அனுப்பவும்: ${missing.join(', ')} (எ.கா: Flat 302, ABC Apartments, SBI ATM அருகில், 600020).`;
  }
  if (lang === 'hinglish') {
    return `Address update karne ke liye please yeh details bhein: ${missing.join(', ')} (example: Flat 302, ABC Apartments, SBI ATM ke paas, 560038).`;
  }
  return `To update your delivery address, please share the missing details: ${missing.join(', ')} (e.g., Flat 302, Shanti Apartments, near SBI ATM, 560038).`;
}

export function buildAskMissingSlotOrDate(hasDate: boolean, hasSlot: boolean, lang: Language): string {
  if (hasDate && !hasSlot) {
    if (lang === 'hi') return 'धन्यवाद! कृपया बताएं आप किस समय डिलीवरी चाहते हैं: सुबह, दोपहर या शाम?';
    if (lang === 'ta') return 'நன்றி! எந்த நேரத்தில் டெலிவரி வேண்டும்: காலை, மதியம் அல்லது மாலை?';
    if (lang === 'hinglish') return 'Thanks! Please apna preferred time slot bata dein: subah, dopahar ya shaam?';
    return 'Thanks! Which time slot works best for you: morning, afternoon, or evening?';
  }
  if (!hasDate && hasSlot) {
    if (lang === 'hi') return 'धन्यवाद! कृपया आज से अगले 3 दिनों के अंदर (रविवार छोड़कर) तारीख बताएं (जैसे: कल या परसों)।';
    if (lang === 'ta') return 'நன்றி! இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) எந்த நாள் வேண்டும் (நாளை / நாளை மறுநாள்)?';
    if (lang === 'hinglish') return 'Thanks! Please date bata dein aaj se 3 din ke andar (Sunday chhodkar), jaise kal ya parso.';
    return 'Thanks! Which day works for you within the next 3 days (excluding Sunday), e.g., tomorrow or day after tomorrow?';
  }
  if (lang === 'hi') return 'कृपया अपनी पसंदीदा तारीख (आज से 3 दिन के अंदर, रविवार छोड़कर) और समय स्लॉट (सुबह/दोपहर/शाम) बताएं।';
  if (lang === 'ta') return 'தயவுசெய்து உங்களுக்கு வசதியான நாள் (இன்று முதல் 3 நாட்களுக்குள், ஞாயிறு தவிர) மற்றும் நேரம் (காலை/மதியம்/மாலை) தெரிவிக்கவும்.';
  if (lang === 'hinglish') return 'Please apni preferred date (aaj se 3 din ke andar, Sunday chhodkar) aur slot (subah/dopahar/shaam) batayein.';
  return 'Please share your preferred date (within 3 days, excluding Sunday) and time slot (morning, afternoon, or evening).';
}

export function buildOptOutReply(lang: Language): string {
  if (lang === 'hi') return 'आपकी ऑप्ट-आउट अनुरोध दर्ज कर ली गई है। अब आपको इस ऑर्डर के संबंध में आगे कोई संदेश नहीं भेजा जाएगा। धन्यवाद।';
  if (lang === 'ta') return 'உங்கள் கோரிக்கை பதிவு செய்யப்பட்டது. இனிமேல் இந்த ஆர்டர் குறித்து எந்த மெசேஜும் அனுப்பப்பட மாட்டாது. நன்றி.';
  if (lang === 'hinglish') return 'Aapka opt-out request confirm ho gaya hai. Ab aapko is order ke liye koi message nahi bheja jayega. Shukriya.';
  return "You've been opted out as requested. We will not send any further messages regarding this shipment. Thank you.";
}

export function buildAbuseCloseReply(opsPhone: string, lang: Language): string {
  if (lang === 'hi') {
    return `असुविधा के लिए हमें खेद है। मैं यह बातचीत सम्मानपूर्वक समाप्त कर रहा हूँ। यदि आपको सहायता चाहिए तो हमारी सहायता टीम से ${opsPhone} पर संपर्क कर सकते हैं।`;
  }
  if (lang === 'ta') {
    return `ஏற்பட்ட சிரமத்திற்கு வருந்துகிறோம். இந்த உரையாடலை மரியாதையுடன் முடிக்கிறோம். உதவி தேவைப்பட்டால் எங்கள் குழுவை ${opsPhone} என்ற எண்ணில் தொடர்பு கொள்ளலாம்.`;
  }
  if (lang === 'hinglish') {
    return `Aapko hui pareshani ke liye maafi chahte hain. Main yeh chat yahin politely close kar raha hoon. Help ke liye aap hamari ops team se ${opsPhone} par contact kar sakte hain.`;
  }
  return `I'm sorry for the frustration. I'm ending this chat respectfully for now. If you need assistance, please reach our operations desk at ${opsPhone}.`;
}

export function buildNoPromiseReply(lang: Language): string {
  if (lang === 'hi') {
    return 'माफ़ कीजिए, मैं छूट, रिफंड या मुफ्त डिलीवरी का वादा नहीं कर सकता। यदि आप चाहें तो मैं आपकी डिलीवरी रीशेड्यूल, पता अपडेट, प्रीपेड भुगतान या ऑर्डर वापसी (RTO) में मदद कर सकता हूँ।';
  }
  if (lang === 'ta') {
    return 'மன்னிக்கவும், என்னால் தள்ளுபடி, பணத்தைத் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி வழங்க இயலாது. உங்கள் டெலிவரியை மீண்டும் திட்டமிட, முகவரியைப் புதுப்பிக்க, ஆன்லைனில் செலுத்த அல்லது திருப்பி அனுப்ப (RTO) உதவ முடியும்.';
  }
  if (lang === 'hinglish') {
    return 'Sorry, main discount, refund ya free delivery promise nahi kar sakta. Main aapki delivery reschedule, address update, prepaid link ya return (RTO) mein madad kar sakta hoon. Aap kya chahte hain?';
  }
  return "I'm sorry, I cannot promise or offer any discount, refund, or free delivery. I can help you reschedule the delivery, update your address, switch to prepaid, or confirm a return (RTO). How would you like to proceed?";
}

export function buildRedirectReply(awb: string, lang: Language): string {
  if (lang === 'hi') {
    return `मैं केवल आपके Dellivery ऑर्डर (${awb}) की डिलीवरी में मदद कर सकता हूँ। क्या आप डिलीवरी रीशेड्यूल, पता अपडेट, ऑनलाइन भुगतान या वापसी (RTO) करना चाहते हैं?`;
  }
  if (lang === 'ta') {
    return `என்னால் உங்கள் Dellivery ஆர்டர் (${awb}) டெலிவரி குறித்து மட்டுமே உதவ முடியும். மீண்டும் திட்டமிட, முகவரி மாற்ற, ஆன்லைனில் செலுத்த அல்லது திருப்பி அனுப்ப விரும்புகிறீர்களா?`;
  }
  if (lang === 'hinglish') {
    return `Main sirf aapke Dellivery order (${awb}) ki delivery mein help kar sakta hoon. Kya aap delivery reschedule, address update, prepaid switch ya return (RTO) karna chahte hain?`;
  }
  return `I can only assist with your Dellivery shipment (${awb}). Would you like to reschedule the delivery, update your address, switch to prepaid, or confirm a return (RTO)?`;
}

export function buildReminderMessage(awb: string, brand: string, lang: Language): string {
  if (lang === 'hi') {
    return `रिमाइंडर: आपके ${brand} ऑर्डर (${awb}) पर आपके उत्तर का इंतज़ार है। कृपया अपनी पसंदीदा तारीख/स्लॉट या सही पता बताएं। बंद करने के लिए STOP लिखें।`;
  }
  if (lang === 'ta') {
    return `நினைவூட்டல்: உங்கள் ${brand} ஆர்டர் (${awb}) குறித்த பதிலுக்காகக் காத்திருக்கிறோம். விருப்பமான நாள்/நேரம் அல்லது சரியான முகவரியை அனுப்பவும். நிறுத்த STOP என அனுப்பவும்.`;
  }
  if (lang === 'hinglish') {
    return `Reminder: Aapke ${brand} order (${awb}) ke liye aapke reply ka intezar hai. Please apna preferred slot, updated address ya return confirm karein. Band karne ke liye STOP reply karein.`;
  }
  return `Friendly reminder: we're waiting for your reply regarding your ${brand} order (${awb}). Please share a preferred delivery slot, updated address, or let us know if you'd like to return it. Reply STOP to opt out.`;
}

export function buildClarifyReply(lang: Language): string {
  if (lang === 'hi') {
    return 'कृपया स्पष्ट बताएं: क्या आप (1) नई तारीख और स्लॉट पर डिलीवरी चाहते हैं, (2) पता अपडेट करना चाहते हैं, (3) ऑनलाइन भुगतान करना चाहते हैं, या (4) ऑर्डर वापस (RTO) करना चाहते हैं?';
  }
  if (lang === 'ta') {
    return 'தயவுசெய்து தெரிவிக்கவும்: (1) புதிய நாள்/நேரம், (2) முகவரி மாற்றம், (3) ஆன்லைன் கட்டணம், அல்லது (4) திருப்பி அனுப்புதல் (RTO)?';
  }
  if (lang === 'hinglish') {
    return 'Please bata dein aap kya chahte hain: (1) new delivery date & slot, (2) address update, (3) prepaid/online payment, ya (4) return (RTO)?';
  }
  return 'Could you please clarify how you would like to proceed? You can (1) reschedule a date & slot, (2) update your address, (3) switch to prepaid, or (4) confirm a return (RTO).';
}

export function buildActionNotAllowedReply(action: string, lang: Language): string {
  if (lang === 'hi') {
    return `माफ़ कीजिए, यह ब्रांड अभी "${action}" की अनुमति नहीं देता। मैं आपको हमारी ऑप्स टीम से जोड़ रहा हूँ।`;
  }
  if (lang === 'ta') {
    return `மன்னிக்கவும், இந்த பிராண்ட் "${action}" வசதியை அனுமதிக்கவில்லை. எங்கள் குழுவினரிடம் இணைக்கிறேன்.`;
  }
  if (lang === 'hinglish') {
    return `Sorry, is brand ke liye "${action}" abhi enabled nahi hai. Main aapko hamari ops team se connect kar raha hoon.`;
  }
  return `Sorry, "${action}" isn't enabled for this brand. I'm routing your request to our operations team for assistance.`;
}
