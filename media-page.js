(() => {
  const navigation = performance.getEntriesByType('navigation')[0];
  const reloading = navigation ? navigation.type === 'reload' : performance.navigation?.type === 1;
  if (reloading) {
    window.location.replace(new URL('index.html', window.location.href).href);
    return;
  }
  const video = document.getElementById('secret-video');
  let starting = false;
  async function play() {
    if (starting || !video.paused || video.ended) return;
    starting = true;
    video.muted = false;
    video.volume = 1;
    try {
      await video.play();
    } catch {} finally {
      starting = false;
    }
  }
  document.addEventListener('pointerdown', play);
  document.addEventListener('keydown', play);
  play();
})();
