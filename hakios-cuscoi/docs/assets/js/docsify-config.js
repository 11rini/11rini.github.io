(function () {
  var esc = function (s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };
  var currentTheme = function () {
    return document.documentElement.getAttribute('data-theme') || 'dark';
  };

  // ---- Mermaid ----
  function renderMermaid() {
    if (!window.mermaid) return;
    var nodes = document.querySelectorAll('.mermaid[data-src]');
    if (!nodes.length) return;
    var dark = currentTheme() === 'dark';
    mermaid.initialize({
      startOnLoad: false,
      theme: 'base',
      themeVariables: dark
        ? { background: '#161b26', primaryColor: '#1d2433', primaryTextColor: '#e4e9f2',
            primaryBorderColor: '#7aa2f7', lineColor: '#8b95a9', secondaryColor: '#232b3d',
            tertiaryColor: '#161b26', fontFamily: 'Inter, sans-serif' }
        : { background: '#ffffff', primaryColor: '#eef2ff', primaryTextColor: '#1b2030',
            primaryBorderColor: '#3b5bdb', lineColor: '#5b6478', secondaryColor: '#f1f4f9',
            tertiaryColor: '#ffffff', fontFamily: 'Inter, sans-serif' }
    });
    nodes.forEach(function (el) {
      el.removeAttribute('data-processed');
      el.innerHTML = esc(el.getAttribute('data-src'));
    });
    mermaid.run({ nodes: nodes });
  }

  // ---- Theme toggle ----
  function addThemeToggle() {
    if (document.getElementById('theme-toggle')) return;
    var btn = document.createElement('button');
    btn.id = 'theme-toggle';
    btn.type = 'button';
    var sync = function () {
      var dark = currentTheme() === 'dark';
      btn.textContent = dark ? 'Light' : 'Dark';
      btn.setAttribute('aria-label', 'Switch to ' + (dark ? 'light' : 'dark') + ' theme');
    };
    btn.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) {}
      sync();
      renderMermaid();
    });
    sync();
    document.body.appendChild(btn);
  }

  // ---- Wrap tables so they scroll sideways on phones ----
  function wrapTables() {
    document.querySelectorAll('.markdown-section table').forEach(function (t) {
      if (t.parentElement.classList.contains('table-wrap')) return;
      var w = document.createElement('div');
      w.className = 'table-wrap';
      t.parentNode.insertBefore(w, t);
      w.appendChild(t);
    });
  }

  window.$docsify = {
    name: 'HakiOS → cuscoi',
    repo: '', // e.g. 'yourname/your-repo' to show a GitHub corner
    homepage: 'INDEX.md',
    loadSidebar: true,
    subMaxLevel: 3,
    auto2top: true,
    topMargin: 16,
    externalLinkTarget: '_blank',
    search: {
      maxAge: 86400000,
      paths: 'auto',
      placeholder: 'Search docs',
      noData: 'No matching results.',
      depth: 4
    },
    pagination: {
      previousText: 'Previous',
      nextText: 'Next',
      crossChapter: true
    },
    copyCode: {
      buttonText: 'Copy',
      errorText: 'Failed',
      successText: 'Copied'
    },
    markdown: {
      renderer: {
        code: function (code, lang) {
          if (lang === 'mermaid') {
            return '<div class="mermaid" data-src="' + esc(code).replace(/"/g, '&quot;') + '">' + esc(code) + '</div>';
          }
          return this.origin.code.apply(this, arguments);
        }
      }
    },
    plugins: [
      function (hook) {
        hook.mounted(addThemeToggle);
        hook.ready(addThemeToggle);
        hook.doneEach(function () {
          addThemeToggle();
          wrapTables();
          renderMermaid();
        });
      }
    ]
  };
})();
