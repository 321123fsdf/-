(() => {
  const codexTab = document.querySelector('.site-nav a[aria-current="page"]');
  const codexSlot = document.getElementById('codex-tab-slot');
  const codexImage = document.getElementById('codex-tab-image');
  let tearClicks = 0;
  let tearReset;
  function resetTear() {
    clearTimeout(tearReset);
    tearClicks = 0;
    codexTab.style.removeProperty('--tear-clicks');
    codexTab.classList.remove('codex-strained');
  }
  codexTab.addEventListener('click', (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (codexSlot.classList.contains('codex-tab-torn')) return;
    clearTimeout(tearReset);
    tearClicks += 1;
    codexTab.classList.add('codex-strained');
    codexTab.style.setProperty('--tear-clicks', String(tearClicks));
    if (tearClicks >= 7) {
      resetTear();
      codexImage.hidden = false;
      codexSlot.classList.add('codex-tab-torn');
      codexTab.setAttribute('tabindex', '-1');
      codexTab.setAttribute('aria-hidden', 'true');
    } else {
      tearReset = setTimeout(resetTear, 1200);
    }
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) resetTear(); });

  const locations = [
    { title: '광장', kind: 'settlements', image: 'Discord_tAFIggDI1j.jpg', description: '당신이 머무는 기지입니다.' },
    { title: '겨울 마을', kind: 'settlements', image: 'Discord_VwfuBAT68a.png', description: 'F.S (Field Survivors) 진영이 지키고 있는 안전한 마을 지역입니다.' },
    { title: '???', kind: 'facilities', image: 'RobloxStudioBeta_TcvQOvRnCq.png', description: '???' },
    { title: '방송지역', kind: 'facilities', image: 'Discord_2gevxbY1GU.png', description: '관제탑과 연결된 방송 지역입니다. 오래 전 연결이 끊겼지만, 어째서인지 방송은 가끔씩 들려온다는 제보가 있습니다.' },
    { title: '알토 기지', kind: 'facilities', image: 'Discord_KetK65Wr5s.jpg', description: '적대적인 "로그" 군대가 자리를 잡은 곳입니다. 하이 리스크, 하이 리턴의 요충지입니다.' },
    { title: '중앙 터널', kind: 'landscapes', image: 'Discord_UKWsxJ0wyV.jpg', description: '알토기지와 겨울 마을, 그리고 용암지대로 가는 터널이 자리한 중앙 갈림길입니다.' },
    { title: '폭풍', kind: 'landscapes', image: 'Discord_zQYgCWiA3P.png', description: '폭풍이 매 시간마다 찾아옵니다. 안전한 지역에 있지 않으면 동사합니다.' },
    { title: '약탈 기지', kind: 'landscapes', image: 'Discord_MuCOBnpbEA.png', description: '약탈자의 기지입니다. 적대적인 스캐브 진영이 가득 자리잡고 있습니다.' },
    { title: '용암 지대', kind: 'landscapes', image: 'Discord_FVfRDzWhV5.png', description: '용암이 다리 아래에 가득 흐르고 있습니다. 그 용암이 어디서 오는지는 알려지지 않았습니다.' }

  ];
  const kindLabels = { settlements: '거주지', facilities: '시설', landscapes: '야외 지역' };
  const grid = document.getElementById('codex-grid');
  const search = document.getElementById('codex-search');
  const dialog = document.getElementById('location-dialog');
  let kind = 'all';
  function openLocation(location) {
    document.getElementById('location-title').textContent = location.title;
    const photo = document.getElementById('location-photo');
    photo.src = `images/${location.image}`;
    photo.alt = location.description;
    document.getElementById('location-kind').textContent = kindLabels[location.kind];
    document.getElementById('location-description').textContent = location.description;
    dialog.showModal();
  }
  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const filtered = locations.filter(location => (kind === 'all' || location.kind === kind) && `${location.title} ${location.description}`.toLocaleLowerCase().includes(query));
    grid.replaceChildren();
    for (const location of filtered) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'location-card';
      button.setAttribute('aria-haspopup', 'dialog');
      const imageWrap = document.createElement('div');
      imageWrap.className = 'location-image';
      const photo = document.createElement('img');
      photo.src = `images/${location.image}`;
      photo.alt = '';
      photo.loading = 'lazy';
      photo.width = 640;
      photo.height = 400;
      imageWrap.append(photo);
      const category = document.createElement('span');
      category.className = 'location-kind';
      category.textContent = kindLabels[location.kind];
      const title = document.createElement('span');
      title.className = 'location-title';
      title.textContent = location.title;
      button.append(imageWrap, category, title);
      button.addEventListener('click', () => openLocation(location));
      grid.append(button);
    }
    document.getElementById('codex-empty').hidden = filtered.length > 0;
    document.getElementById('codex-count').textContent = `전체 ${locations.length}개 지역 중 ${filtered.length}개`;
  }
  document.querySelectorAll('[data-kind]').forEach(button => {
    button.addEventListener('click', () => {
      kind = button.dataset.kind;
      document.querySelectorAll('[data-kind]').forEach(tab => tab.setAttribute('aria-pressed', String(tab === button)));
      render();
    });
  });
  search.addEventListener('input', render);
  render();
})();
