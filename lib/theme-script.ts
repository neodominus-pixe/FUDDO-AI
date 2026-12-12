/* Runs before the first paint, so a dark-mode visitor never gets a white flash
   on the way in. Kept to one statement and inlined for that reason -- anything
   loaded as a module would arrive after the page has already been painted.
   The second statement turns on the landing intro, also before paint, so returning visitors never see a flash of it. */
export const themeScript = `try{var t=localStorage.getItem('fuddo-theme');document.documentElement.dataset.theme=(t==='light'||t==='dark')?t:(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}catch(e){}try{if(location.pathname==='/'&&!sessionStorage.getItem('fuddo-intro')&&!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.dataset.intro=''}catch(e){}`
