// Mail providers anyone can open an address with: approving one person there says nothing about the next.
// One that is missing counts as a company, so add it here.
const ANYONES = new Set([
  // Addresses that pass mail on and hide the real one.
  'privaterelay.appleid.com', 'mozmail.com', 'relay.firefox.com', 'duck.com', 'simplelogin.com', 'simplelogin.co', 'simplelogin.fr', 'simplelogin.io', 'aleeas.com', 'slmail.me', '8alias.com', 'dralias.com', 'silomails.com', 'slmails.com',
  'passmail.net', 'passmail.com', 'passinbox.com', 'passfwd.com', 'anonaddy.com', 'anonaddy.me', 'addy.io', 'erine.email', 'burnermail.io', 'spamgourmet.com',
  // Everywhere.
  'gmail.com', 'googlemail.com', 'icloud.com', 'me.com', 'mac.com', 'msn.com', 'windowslive.com', 'aol.com', 'aim.com', 'proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me',
  'tutanota.com', 'tutanota.de', 'tutamail.com', 'tuta.io', 'tuta.com', 'keemail.me', 'fastmail.com', 'fastmail.fm', 'hey.com', 'mail.com', 'email.com', 'usa.com', 'zoho.com', 'zohomail.com', 'zoho.eu', 'zohomail.eu', 'rocketmail.com', 'hushmail.com', 'hush.com',
  'inbox.com', 'lycos.com', 'excite.com', 'runbox.com', 'startmail.com', 'mailfence.com', 'kolabnow.com', 'skiff.com', 'riseup.net', 'disroot.org', 'autistici.org', 'inventati.org', 'systemli.org', 'cock.li',
  // Italy.
  'libero.it', 'virgilio.it', 'tiscali.it', 'alice.it', 'tim.it', 'tin.it', 'email.it', 'inwind.it', 'iol.it', 'blu.it', 'giallo.it', 'fastwebnet.it', 'vodafone.it', 'teletu.it', 'tele2.it', 'poste.it', 'interfree.it', 'supereva.it', 'katamail.com', 'pec.it', 'legalmail.it', 'arubapec.it', 'postecert.it',
  // The rest of western and northern Europe.
  'web.de', 't-online.de', 'magenta.de', 'freenet.de', 'arcor.de', 'email.de', 'mailbox.org', 'posteo.de', 'posteo.net', 'posteo.org', 'aon.at', 'a1.net', 'chello.at', 'bluewin.ch', 'sunrise.ch', 'hispeed.ch',
  'orange.fr', 'free.fr', 'laposte.net', 'sfr.fr', 'wanadoo.fr', 'neuf.fr', 'bbox.fr', 'club-internet.fr', 'numericable.fr', 'aliceadsl.fr', 'telenet.be', 'skynet.be', 'proximus.be', 'scarlet.be', 'ziggo.nl', 'kpnmail.nl', 'planet.nl', 'hetnet.nl', 'home.nl', 'xs4all.nl', 'upcmail.nl', 'chello.nl', 'casema.nl', 'quicknet.nl',
  'btinternet.com', 'btopenworld.com', 'sky.com', 'virginmedia.com', 'ntlworld.com', 'blueyonder.co.uk', 'talktalk.net', 'tiscali.co.uk', 'o2.co.uk', 'eircom.net', 'eircom.ie', 'telefonica.net', 'movistar.es', 'terra.es', 'ono.com', 'sapo.pt', 'netcabo.pt', 'clix.pt',
  'telia.com', 'comhem.se', 'bredband.net', 'spray.se', 'online.no', 'mail.dk', 'jubii.dk', 'luukku.com', 'suomi24.fi', 'kolumbus.fi', 'elisanet.fi', 'saunalahti.fi',
  // Central and eastern Europe.
  'wp.pl', 'o2.pl', 'onet.pl', 'onet.eu', 'poczta.onet.pl', 'op.pl', 'vp.pl', 'interia.pl', 'interia.eu', 'poczta.fm', 'tlen.pl', 'gazeta.pl', 'go2.pl', 'seznam.cz', 'email.cz', 'post.cz', 'centrum.cz', 'atlas.cz', 'volny.cz', 'azet.sk', 'zoznam.sk', 'centrum.sk', 'pobox.sk',
  'freemail.hu', 'citromail.hu', 'indamail.hu', 'abv.bg', 'mail.bg', 'dir.bg', 'siol.net', 'net.hr', 'otenet.gr', 'forthnet.gr', 'inbox.lv', 'mail.ee', 'hot.ee', 'mail.ru', 'bk.ru', 'list.ru', 'inbox.ru', 'internet.ru', 'ya.ru', 'rambler.ru', 'lenta.ru', 'ukr.net', 'i.ua', 'meta.ua', 'bigmir.net', 'tut.by',
  // The Americas.
  'comcast.net', 'xfinity.com', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net', 'pacbell.net', 'ameritech.net', 'swbell.net', 'cox.net', 'charter.net', 'spectrum.net', 'roadrunner.com', 'earthlink.net', 'mindspring.com', 'optonline.net', 'optimum.net', 'frontier.com', 'frontiernet.net', 'windstream.net', 'centurylink.net', 'embarqmail.com', 'juno.com', 'netzero.net', 'netzero.com',
  'rogers.com', 'shaw.ca', 'sympatico.ca', 'bell.net', 'telus.net', 'videotron.ca', 'cogeco.ca', 'eastlink.ca', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'globomail.com', 'oi.com.br', 'zipmail.com.br', 'prodigy.net.mx', 'fibertel.com.ar',
  // Asia, Africa and the Pacific.
  'qq.com', 'vip.qq.com', 'foxmail.com', '163.com', 'vip.163.com', '126.com', 'yeah.net', 'sina.com', 'sina.cn', 'sohu.com', '139.com', '189.cn', 'aliyun.com', '21cn.com', 'tom.com', 'pchome.com.tw', 'netvigator.com', 'naver.com', 'daum.net', 'hanmail.net', 'nate.com', 'kakao.com',
  'docomo.ne.jp', 'ezweb.ne.jp', 'au.com', 'softbank.ne.jp', 'i.softbank.jp', 'nifty.com', 'biglobe.ne.jp', 'excite.co.jp', 'rediffmail.com', 'rediff.com', 'singnet.com.sg', 'walla.co.il', 'walla.com', 'netvision.net.il', 'bezeqint.net', 'mynet.com', 'telkomsa.net', 'mweb.co.za', 'webmail.co.za', 'vodamail.co.za',
  'bigpond.com', 'bigpond.net.au', 'optusnet.com.au', 'iinet.net.au', 'tpg.com.au', 'ozemail.com.au', 'xtra.co.nz',
  // Test and throwaway mail.
  'resend.dev', 'mailinator.com', 'yopmail.com', 'guerrillamail.com', 'sharklasers.com', 'temp-mail.org', 'trashmail.com', 'maildrop.cc'
]);
// Under any country's ending; students. and studenti. are a university's thousands.
const ANYONES_NAMES = new Set(['yahoo', 'ymail', 'outlook', 'hotmail', 'live', 'gmx', 'yandex', 'students', 'student', 'studenti']);

export const domainOf = email => email.slice(email.lastIndexOf('@') + 1);
/** Gmail delivers an address with or without dots, at either of its two domains, to one person. */
const GMAIL = new Set(['gmail.com', 'googlemail.com']);
/** What two addresses of one mailbox have in common: only for comparing, the address itself is stored and shown. */
export const mailboxOf = email => GMAIL.has(domainOf(email)) ? email.slice(0, email.lastIndexOf('@')).replaceAll('.', '') + '@gmail.com' : email;
/** Whether an address may come in without the admin: a +tag is the same mailbox under a new name, and a domain in other letters can look like another one. */
export const isPlainAddress = email => !email.includes('+') && /^[\x21-\x7e]+$/.test(domainOf(email));
/** True for a domain whose addresses belong to one organisation, as far as this list knows. */
export const isCompanyDomain = domain => !ANYONES.has(domain) && !ANYONES_NAMES.has(domain.split('.')[0]);
