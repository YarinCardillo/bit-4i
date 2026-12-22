// ?lang=it or ?lang=en picks the language for this visit and keeps it; it runs before the app's text table reads the saved choice.
const asked = new URLSearchParams(location.search).get('lang');
if (asked === 'it' || asked === 'en') {
  try { localStorage.setItem('bit4i.language', asked); } catch { /* the choice only lasts if the browser lets it be saved */ }
}
