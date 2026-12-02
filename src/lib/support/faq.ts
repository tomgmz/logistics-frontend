/**
 * The client help assistant's knowledge: frequently asked questions about using
 * the client portal, and a small matcher that picks the best answer for what
 * the client typed.
 *
 * Deliberately rule-based, not an AI model: every answer here was written
 * against how the system actually behaves, so the assistant can't invent a
 * policy. When nothing matches well, it says so and offers a ticket.
 *
 * Keep answers in step with the system. The rules they describe live in:
 *   booking lead time / limits   backend booking.service (validateScheduleDate), lib/booking-limits
 *   approval + notifications     notification.service STAGE_CONFIG
 *   completion / report problem  booking.service confirmCompletionService, completion.scheduler
 */

export interface FaqEntry {
  id:        string
  question:  string
  answer:    string
  /** Words and short phrases that point at this answer. Lower case. */
  keywords:  string[]
  /** Where in the portal this is done, offered as a button with the answer. */
  link?:     { href: string; label: string }
  /** Ticket topic to pre-select if this answer didn't help. */
  category:  'booking' | 'delivery' | 'tracking' | 'documents' | 'account' | 'other'
  /** Only for visitors on the landing page (signed-in clients never need it). */
  audience?: 'public'
}

export const FAQ: FaqEntry[] = [
  {
    id: 'become-client',
    question: 'How do I become a client?',
    answer:
      'Accounts are set up by our team, so there is no sign-up form. Send us a message through the contact form ' +
      'on this page with your company name and what you need delivered, and we will reply by email. Once your ' +
      'account is ready you sign in with the email address you gave us.',
    keywords: ['become a client', 'sign up', 'signup', 'register', 'create account', 'get an account', 'new client', 'partner', 'work with you', 'apply'],
    category: 'account',
    audience: 'public',
  },
  {
    id: 'what-we-deliver',
    question: 'What do you deliver?',
    answer:
      'We move goods business to business, mainly fast-moving consumer goods (FMCG): from your warehouse or ' +
      'supplier to stores and distribution points, with a company truck and driver, live tracking and photo ' +
      'proof at every drop-off.',
    keywords: ['what do you deliver', 'services', 'service', 'fmcg', 'what kind', 'cargo type', 'goods', 'business', 'b2b', 'trucking'],
    category: 'other',
    audience: 'public',
  },
  {
    id: 'book',
    question: 'How do I book a delivery?',
    answer:
      'Go to Booking and follow the steps: the pickup point, up to 3 drop-off points, your cargo, then the ' +
      'date and call time. You don\'t choose the truck: our Operations Manager assigns the vehicle and driver ' +
      'after your booking is approved.',
    keywords: ['book', 'new booking', 'create a booking', 'order', 'how to book', 'make a booking', 'place a booking'],
    link: { href: '/client/booking', label: 'Open Booking' },
    category: 'booking',
  },
  {
    id: 'lead-time',
    question: 'How far ahead do I need to book?',
    answer:
      'Same-day bookings are accepted until 12:00 noon, Monday to Saturday, with a call time later than ' +
      'the time you book. After 12:00 noon on any day, and all day on Sundays, the earliest date you can pick is ' +
      'tomorrow. You can ' +
      'book up to one month in advance (the same date next month). Call times are set in 5-minute steps.',
    keywords: ['same day', 'today', 'tomorrow', 'advance', 'ahead', 'earliest', 'lead time', 'urgent', 'rush', 'how soon'],
    link: { href: '/client/booking', label: 'Open Booking' },
    category: 'booking',
  },
  {
    id: 'hours',
    question: 'What are your office hours? Do you deliver on Sundays?',
    answer:
      'Our office reviews bookings Monday to Saturday, 8:00 AM to 5:00 PM. A booking sent outside those hours ' +
      'is still received and is reviewed on the next working day. Deliveries themselves run 7 days a week, ' +
      'Sundays included.',
    keywords: ['hours', 'office hours', 'open', 'sunday', 'weekend', 'holiday', 'saturday', 'time', 'closed', 'oras', 'anong oras', 'hanggang', 'sarado', 'linggo'],
    category: 'booking',
  },
  {
    id: 'dropoffs',
    question: 'How many drop-off points can one booking have?',
    answer:
      'Up to 3 drop-off points per booking. If you need more, split them across two bookings. Our team plans the ' +
      'route order; the driver may change the order on the road (for example if a site is closed), and you ' +
      'will see where the truck is heading on Transit Tracking.',
    keywords: ['drop off', 'dropoff', 'drop-off', 'destinations', 'stops', 'how many', 'multiple', 'more than'],
    category: 'booking',
  },
  {
    id: 'approval',
    question: 'How do I know if my booking was approved or rejected?',
    answer:
      'You get a notification (the bell at the top) as soon as the General Manager or the Company ' +
      'Administrator approves or rejects it. A rejection always includes the reason. You can see the status ' +
      'of every booking in Transaction History.',
    keywords: ['approved', 'approve', 'approval', 'rejected', 'declined', 'status', 'pending', 'still pending', 'waiting', 'accepted'],
    link: { href: '/client/history', label: 'Open Transaction History' },
    category: 'booking',
  },
  {
    id: 'rejected',
    question: 'My booking was rejected. What now?',
    answer:
      'The notification and the booking in Transaction History show the reason it was turned down. Open it and ' +
      'choose Edit & Resubmit: fix what the reason mentions (often the date, cargo details or an address) and ' +
      'resubmit; it goes back for approval with the same booking number. A booking can be resubmitted at most 3 ' +
      'times; if it is rejected again after the third resubmission, that rejection is final (no Edit & ' +
      'Resubmit or Cancel Booking), so make a new booking if you still need the delivery. Or choose Cancel ' +
      'Booking. If the reason ' +
      'is unclear, tap "Talk to our team" in the help assistant and we will explain.',
    keywords: ['rejected', 'reject', 'declined', 'denied', 'cancelled by', 'why rejected', 'reason'],
    link: { href: '/client/history', label: 'Open Transaction History' },
    category: 'booking',
  },
  {
    id: 'change-cancel',
    question: 'Can I change or cancel a booking?',
    answer:
      'While a booking is still waiting for approval you can change it yourself: open it in Transaction History ' +
      'and choose Edit Booking. You can change any detail (date, time, pick-up, drop-offs, cargo and documents); ' +
      'saving keeps the same booking number and its place in the approval queue. ' +
      'Once a booking is approved, changes and cancellations go through our team so the vehicle and driver can ' +
      'be updated too. In the help assistant tap "Talk to our team" and send the booking reference and what you ' +
      'need changed; we reply in the same conversation (and by email if you are away).',
    keywords: ['cancel', 'cancellation', 'change', 'edit', 'modify', 'reschedule', 'update booking', 'wrong date', 'wrong address'],
    category: 'booking',
  },
  {
    id: 'track',
    question: 'How do I track my delivery?',
    answer:
      'Every delivery can be followed live. Once the truck is on the road, clients see it move on the map under ' +
      'Transit Tracking, with the estimated arrival at each drop-off, which drop-offs are done, and which one ' +
      'the driver is heading to. A photo is taken at every drop-off as proof.',
    keywords: ['track', 'tracking', 'where is', 'location', 'live', 'map', 'eta', 'arrival', 'when will', 'truck now'],
    link: { href: '/client/tracking', label: 'Open Transit Tracking' },
    category: 'tracking',
  },
  {
    id: 'no-truck-on-map',
    question: 'Why can\'t I see the truck on the map?',
    answer:
      'The truck appears only while the delivery is in transit, from the moment the driver confirms loading at ' +
      'your pickup point. Before that the map shows the planned route. If it is in transit and still not ' +
      'showing, the driver may be in an area with no signal; the position updates again once they reconnect.',
    keywords: ['not showing', 'cant see', 'can\'t see', 'no truck', 'map empty', 'not moving', 'stuck', 'not updating'],
    link: { href: '/client/tracking', label: 'Open Transit Tracking' },
    category: 'tracking',
  },
  {
    id: 'arrival-window',
    question: 'When will my delivery arrive?',
    answer:
      'There is no planned arrival time given in advance. The truck must be at your pickup point by your call ' +
      'time (the pick-up time you booked). Once the driver starts the delivery, Transit Tracking shows a live ' +
      'estimate for each drop-off based on traffic, which updates as the truck moves.',
    keywords: ['planned', 'window', 'arrival time', 'arrive', 'estimate', 'eta', 'late', 'delay', 'delayed', 'on time'],
    link: { href: '/client/tracking', label: 'Open Transit Tracking' },
    category: 'tracking',
  },
  {
    id: 'multi-trip',
    question: 'My cargo needs more than one truckload. How does that work?',
    answer:
      'The same truck makes several trips: it loads at your pickup point, unloads at the drop-off, and comes ' +
      'back for the next load. Each load has its own loading and delivery photo. On Transit Tracking a ' +
      'drop-off shows "2/3 loads" and is only marked done when the last load arrives.',
    keywords: ['trips', 'multiple trips', 'loads', 'truckload', 'too big', 'large', 'second trip', 'partial'],
    category: 'delivery',
  },
  {
    id: 'confirm-completion',
    question: 'The driver finished. Do I need to do anything?',
    answer:
      'Yes, please confirm it. When the last drop-off is done you get a notification and an email asking you to ' +
      'confirm the booking is complete, or to report a problem. If you do neither, it completes automatically ' +
      '3 days after delivery.',
    keywords: ['complete', 'completed', 'confirm', 'finished', 'done', 'delivered', 'mark complete', 'close booking'],
    link: { href: '/client/history', label: 'Open Transaction History' },
    category: 'delivery',
  },
  {
    id: 'report-problem',
    question: 'Something was wrong with my delivery. How do I report it?',
    answer:
      'Open the booking in Transaction History and choose "Report a problem" before you confirm it. That stops ' +
      'the automatic completion and alerts our Operations team. Once they mark it resolved you get a fresh 3 ' +
      'days to confirm, or to report again.',
    keywords: ['problem', 'issue', 'damaged', 'damage', 'missing', 'wrong', 'complaint', 'broken', 'short', 'incomplete', 'report'],
    link: { href: '/client/history', label: 'Open Transaction History' },
    category: 'delivery',
  },
  {
    id: 'proof',
    question: 'Where can I see the proof of delivery?',
    answer:
      'Open the booking in Transaction History. It shows the photo taken at each drop-off (with time, place and ' +
      'plate stamped on it), the proof of pickup photos, and the delivery documents our team has added. ' +
      'If a drop-off has no photo (for example the driver\'s phone failed), our team adds the signed delivery ' +
      'receipt for it, and it appears there.',
    keywords: ['proof', 'pod', 'photo', 'picture', 'receipt', 'documents', 'delivery receipt', 'dr', 'signed', 'evidence'],
    link: { href: '/client/history', label: 'Open Transaction History' },
    category: 'documents',
  },
  {
    id: 'notifications',
    question: 'How will you contact me about my bookings?',
    answer:
      'Through the bell at the top of the portal (approval, rejection, delivery finished and more) and by email ' +
      'for the important steps, like a finished delivery that needs your confirmation. When you talk to our team ' +
      'in the help assistant, their replies show in Messages, and by email if you are away. Support tickets are ' +
      'answered by email.',
    keywords: ['notification', 'notify', 'email', 'contact me', 'updates', 'alerts', 'bell', 'message'],
    category: 'account',
  },
  {
    id: 'password',
    question: 'I forgot my password or can\'t sign in.',
    answer:
      'On the sign-in page choose "Forgot password". Your request goes to our IT Administrator, who sends ' +
      'you a reset link by email. The link works once and expires 5 minutes after it is sent, so open it ' +
      'soon. Asking again does not create a second request: it reminds the administrator, and replaces a link that ' +
      'expired. If you get back in another way (signing in or changing your password), the request closes on its ' +
      'own. Any email address works for an account (Gmail, Yahoo, Outlook or a company domain), as long as you ' +
      'can receive mail there. After 3 wrong passwords or codes in a row, the account locks for 3 minutes; wait, ' +
      'then try again. After 9 wrong tries in a row (three of those locks) it stays locked until you reset your ' +
      'password with "Forgot password"; we email you when that happens, and the IT Administrator is told. ' +
      'Already signed in and want a new password? Open Profile (your name at the bottom of the sidebar) and ' +
      'choose Request Change Password: it goes to the IT Administrator the same way, and after you set the new ' +
      'password you sign in again on every device. A new password needs at least 8 characters with a capital ' +
      'letter, a small letter, a number and a special character (such as ! @ # $). If you need back in quickly, ' +
      'you can also call or message us: the IT Administrator can reset your password and give you a temporary ' +
      'password in person or by phone. You get an email saying your password was reset (the email never contains ' +
      'the password), and the temporary password works for 7 days. When you sign in with it we also email you a ' +
      '6-digit code to enter, so the temporary password alone is not enough; then you set your own. A reset password is never sent by email, text or chat, and we never ask for yours; if anyone does, ' +
      'do not use it and tell us. Profile also has your User Guide, a step-by-step PDF written ' +
      'for your role (the Client guide for clients) that opens in a new tab.',
    keywords: ['password', 'forgot', 'reset', 'change password', 'sign in', 'login', 'log in', 'locked', 'cant login', 'otp', 'code', 'user guide', 'manual', 'guide'],
    category: 'account',
  },
  {
    id: 'account-details',
    question: 'How do I change my company details or contact person?',
    answer:
      'Company details are kept by our team so your bookings stay consistent. In the help assistant tap "Talk to ' +
      'our team" and tell us what needs to change (company name, address, contact person, phone); we update it ' +
      'and confirm in the conversation.',
    keywords: ['company name', 'address', 'contact person', 'phone number', 'change details', 'update account', 'profile', 'account'],
    category: 'account',
  },
  {
    id: 'pricing',
    question: 'How much does a delivery cost? How do I pay?',
    answer:
      'This system handles bookings and deliveries only: no prices, amounts or payments are shown or taken ' +
      'here. Rates and payment are arranged with our team directly. Send us your question through the contact ' +
      'form, or through "Talk to our team" in the help assistant if you are already a client.',
    keywords: ['how much', 'price', 'pricing', 'cost', 'rate', 'quote', 'pay', 'payment', 'invoice', 'billing', 'charge', 'fee'],
    category: 'other',
  },
  {
    id: 'second-driver',
    question: 'Why are there two drivers on my booking?',
    answer:
      'Routes longer than 30 km by road always get a second driver for safety. Shorter routes have one driver, ' +
      'sometimes with a helper. Both drivers can confirm the pickup, the drop-offs and the proof photos, so a ' +
      'confirmation may show either driver’s name.',
    keywords: ['two drivers', 'second driver', 'helper', 'crew', 'driver name', 'who is the driver', 'driver'],
    category: 'delivery',
  },
]

/* ── Matching ─────────────────────────────────────────────────────────────── */

const STOP = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'i', 'my', 'me', 'we', 'our', 'to', 'of', 'for', 'and', 'or', 'it',
  'do', 'does', 'can', 'how', 'what', 'why', 'when', 'where', 'in', 'on', 'at', 'with', 'you', 'your', 'be',
  'this', 'that', 'there', 'please', 'hi', 'hello', 'po', 'ba', 'yung', 'ang', 'ng', 'sa', 'na',
])

function normalize(text: string): string {
  return text.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function tokens(text: string): string[] {
  return normalize(text).split(' ').filter((t) => t.length > 1 && !STOP.has(t))
}

export interface FaqMatch {
  entry: FaqEntry
  score: number
}

/**
 * Score every entry against the question: a matching keyword phrase is worth
 * more the longer it is, words shared with the FAQ's own question count a
 * little. Returns the best few, best first. Never picks an answer by itself:
 * the help assistant sends every typed question to the AI and only offers
 * these as "Is it one of these?" when the AI can't answer.
 */
export function matchFaq(question: string, limit = 3, publicVisitor = false): FaqMatch[] {
  const text  = ` ${normalize(question)} `
  const words = new Set(tokens(question))
  if (words.size === 0) return []

  return FAQ
    .filter((entry) => publicVisitor || entry.audience !== 'public')
    .map((entry) => {
      let score = 0
      for (const k of entry.keywords) {
        const phrase = normalize(k)
        if (!phrase) continue
        if (text.includes(` ${phrase} `)) score += phrase.includes(' ') ? 3 : 2
        else if (!phrase.includes(' ') && [...words].some((w) => w.length > 3 && (w.startsWith(phrase) || phrase.startsWith(w)))) score += 1
      }
      for (const w of tokens(entry.question)) if (words.has(w)) score += 0.5
      return { entry, score }
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/**
 * Small talk: a greeting, thanks or goodbye on its own (English, Filipino,
 * Taglish). Answered right away with a fixed reply; never sent to the AI (it
 * has no passage to cite, so it would be refused) or treated as "no answer".
 * A greeting followed by a real question ("hi, how do I book?") is not small
 * talk: the question is answered as usual.
 */
export type SmallTalk = 'greeting' | 'thanks' | 'bye'

const SMALL_TALK: [SmallTalk, RegExp][] = [
  ['greeting', /^(hi+|hello+|hey+|helo|hallo|yo|good (morning|afternoon|evening|day)|morning|magandang (umaga|hapon|gabi|araw)|kumusta|kamusta|musta|ola|hola)( (po|there|team|8338|everyone|ulit))*$/],
  ['thanks', /^(thanks?|thank you( (so|very) much)?|ty|tnx|thx|salamat( po)?|maraming salamat( po)?|ok(ay)? thanks?|got it,? thanks?|noted,? thanks?)( po)?$/],
  ['bye', /^(bye+|goodbye|see you|paalam|ingat|sige( po)?|ok(ay)? bye)( po)?$/],
]

export function smallTalk(text: string): SmallTalk | null {
  const t = text.toLowerCase().replace(/[!?.,~:)(]+/g, ' ').replace(/\s+/g, ' ').trim()
  for (const [kind, re] of SMALL_TALK) if (re.test(t)) return kind
  return null
}

/** Shown as quick replies before the client types anything. */
export const STARTER_QUESTIONS = ['book', 'track', 'confirm-completion', 'report-problem', 'proof', 'password']
  .map((id) => FAQ.find((f) => f.id === id)!)

/** Quick replies for a visitor on the landing page. */
export const PUBLIC_STARTER_QUESTIONS = ['become-client', 'what-we-deliver', 'hours', 'track', 'pricing', 'password']
  .map((id) => FAQ.find((f) => f.id === id)!)
