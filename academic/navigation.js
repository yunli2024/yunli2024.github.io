// Native links and the course list work offline and with JavaScript disabled.
const languageLink = document.querySelector('.language-link');
const sectionLinks = [...document.querySelectorAll('.visible-links a[href^="#"]')];

function syncLocation() {
  const hash = window.location.hash;
  languageLink.hash = document.getElementById(hash.slice(1)) ? hash : '';
  for (const link of sectionLinks) {
    if (link.hash === hash) {
      link.setAttribute('aria-current', 'location');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

syncLocation();
window.addEventListener('hashchange', syncLocation);
