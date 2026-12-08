(function () {
  'use strict';

  var CFG = window.CONFIG, CATS = window.CATEGORIES, PLACES = window.PLACES;
  var COURSES = window.COURSES, TASTES = window.TASTES, HOURS = window.HOURS || {}, PHOTOS = window.PHOTOS || {};
  var SEG_INDEX = { f20: 0, m20: 1, f30: 2, m30: 3, f40: 4, m40: 5 };
  var V = CFG.venue;
  var hasVenue = V.lat != null && V.lng != null;
  var KAKAO = window.KAKAO || {}, UNV = window.UNVERIFIED || [];
  PLACES.forEach(function (p) {
    var k = KAKAO[p.id];
    if (k) { p.lat = k[0]; p.lng = k[1]; p.approx = false; p.km = k[2]; p.min = k[3]; p.kplace = k[4] || null; }
    p.unverified = UNV.indexOf(p.id) >= 0;
  });

  var state = { cat: 'all', q: '', sort: 'default', user: null, current: null };
  var favs = loadFavs();
  var A = null; // 지도 어댑터 (네이버 또는 Leaflet)

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function byId(id) { return PLACES.filter(function (p) { return p.id === id; })[0]; }
  function cleanName(p) { return p.name.replace(/\s*\(.*\)/, ''); }
  function loadFavs() { try { return JSON.parse(localStorage.getItem('daegu-favs') || '[]'); } catch (e) { return []; } }
  function saveFavs() { try { localStorage.setItem('daegu-favs', JSON.stringify(favs)); } catch (e) { /* 무시 */ } }

  function dist(a, b) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function venuePt() { return [V.lat, V.lng]; }

  /* ---------- 외부 지도 링크 (카카오맵 · 네이버 · T맵) ---------- */
  function q2(p) { return encodeURIComponent(cleanName(p) + ' 대구'); }
  function linksFor(p) {
    var kk = p.kplace || ('https://map.kakao.com/link/search/' + q2(p));
    return '<a href="' + kk + '" target="_blank" rel="noopener">카카오맵</a>' +
           '<a href="https://map.naver.com/p/search/' + q2(p) + '" target="_blank" rel="noopener">네이버지도</a>' +
           '<a href="tmap://search?name=' + q2(p) + '">T맵</a>';
  }
  function routeLinks(p) {
    var s = encodeURIComponent(V.name), e = encodeURIComponent(cleanName(p));
    return '<a class="btn small" href="https://map.kakao.com/?sName=' + s + '&eName=' + e + '" target="_blank" rel="noopener">카카오맵 길찾기</a>' +
           '<a class="btn small ghost" href="https://map.naver.com/p/search/' + q2(p) + '" target="_blank" rel="noopener">네이버지도에서 열기</a>' +
           '<a class="btn small ghost" href="tmap://search?name=' + q2(p) + '">T맵에서 열기</a>';
  }

  /* ============================================================
   * 지도 어댑터: 네이버 지도 (키가 있을 때) / Leaflet (대체)
   * 공통 메서드: setMarkers(list,onClick), focus(p), openInfo(p),
   *   route(points), clearRoute(), fit(points), setUser(pt), zoomTo(pt,z)
   * ============================================================ */
  function popupHtml(p) {
    return '<div style="padding:6px 8px;max-width:220px"><b>' + esc(p.name) + '</b><br><span style="font-size:12px;color:#777">' + esc(p.addr) + '</span></div>';
  }
  function pinHtml(color, label, cls) {
    if (cls === 'venue') {
      return '<div class="pin-heart" title="' + esc(V.name) + '"><svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 2.8 4.5 6.4 4.5c2 0 3.9 1 5.6 3 1.7-2 3.6-3 5.6-3 3.6 0 5.5 3.7 4 7.2C19.500 16.400 12 21 12 21z" fill="#ff5fa2" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg></div>';
    }
    return '<div class="pin ' + (cls || '') + '" style="background:' + color + '"><span>' + label + '</span></div>';
  }

  function createNaver() {
    var nm = naver.maps, ms = {}, line = null, userMk = null;
    var map = new nm.Map('map', {
      center: new nm.LatLng(CFG.mapCenter[0], CFG.mapCenter[1]), zoom: CFG.mapZoom,
      zoomControl: true, zoomControlOptions: { position: nm.Position.TOP_RIGHT }
    });
    var iw = new nm.InfoWindow({ borderWidth: 1, anchorSkew: true });
    function ll(pt) { return new nm.LatLng(pt[0], pt[1]); }
    if (hasVenue) {
      var vm = new nm.Marker({ position: ll(venuePt()), map: map, icon: { content: pinHtml('#e0a800', '예', 'venue'), anchor: new nm.Point(17, 30) } });
      nm.Event.addListener(vm, 'click', function () { iw.setContent('<div style="padding:6px 8px"><b>' + esc(V.name) + '</b><br><span style="font-size:12px;color:#777">' + esc(V.address) + '</span></div>'); iw.open(map, vm); });
    }
    return {
      name: 'naver', relayout: function () { nm.Event.trigger(map, 'resize'); },
      setMarkers: function (list, onClick) {
        Object.keys(ms).forEach(function (k) { ms[k].setMap(null); });
        ms = {};
        list.forEach(function (p, i) {
          var m = new nm.Marker({ position: ll([p.lat, p.lng]), map: map, icon: { content: pinHtml(CATS[p.cat].color, i + 1), anchor: new nm.Point(13, 26) } });
          nm.Event.addListener(m, 'click', function () { onClick(p); });
          ms[p.id] = m;
        });
      },
      openInfo: function (p) { if (ms[p.id]) { iw.setContent(popupHtml(p)); iw.open(map, ms[p.id]); } },
      zoomTo: function (pt, z) { map.setCenter(ll(pt)); map.setZoom(z); },
      fit: function (pts) {
        if (!pts.length) return;
        var b = new nm.LatLngBounds(ll(pts[0]), ll(pts[0]));
        pts.forEach(function (pt) { b.extend(ll(pt)); });
        map.fitBounds(b, { top: 40, right: 40, bottom: 40, left: 40 });
      },
      route: function (pts) {
        this.clearRoute();
        line = new nm.Polyline({ map: map, path: pts.map(ll), strokeColor: '#b5524a', strokeWeight: 4, strokeStyle: 'shortdash', strokeOpacity: .9 });
      },
      clearRoute: function () { if (line) { line.setMap(null); line = null; } },
      setUser: function (pt) {
        if (userMk) userMk.setMap(null);
        userMk = new nm.Marker({ position: ll(pt), map: map, icon: { content: '<div class="me"></div>', anchor: new nm.Point(8, 8) } });
      }
    };
  }

  function createLeaflet() {
    var ms = {}, line = null, userMk = null;
    var map = L.map('map', { scrollWheelZoom: false }).setView(CFG.mapCenter, CFG.mapZoom);
    map.on('click', function () { map.scrollWheelZoom.enable(); });
    var OSM = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
    var ESRI = { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', attr: 'Tiles &copy; Esri' };
    var OSMDE = { url: 'https://tile.openstreetmap.de/{z}/{x}/{y}.png', attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' };
    var served = location.protocol === 'http:' || location.protocol === 'https:';
    var chain = served ? [OSM, ESRI, OSMDE] : [ESRI, OSMDE, OSM];
    var ti = 0, terr = 0;
    var tiles = L.tileLayer(chain[0].url, { maxZoom: 19, maxNativeZoom: 18, attribution: chain[0].attr }).addTo(map);
    tiles.on('tileerror', function () {
      terr++;
      if (terr >= 4 && ti < chain.length - 1) {
        ti++; terr = 0; tiles.setUrl(chain[ti].url);
        map.attributionControl.removeAttribution(chain[ti - 1].attr);
        map.attributionControl.addAttribution(chain[ti].attr);
      }
    });
    function icon(html, w, h) { return L.divIcon({ className: '', iconSize: [w, h], iconAnchor: [w / 2, h], popupAnchor: [0, -h + 2], html: html }); }
    if (hasVenue) {
      L.marker(venuePt(), { icon: icon(pinHtml('#e0a800', '예', 'venue'), 32, 32) }).addTo(map)
        .bindPopup('<b>' + esc(V.name) + '</b><br>' + esc(V.address));
    }
    return {
      name: 'leaflet', relayout: function () { map.invalidateSize(); },
      setMarkers: function (list, onClick) {
        Object.keys(ms).forEach(function (k) { map.removeLayer(ms[k]); });
        ms = {};
        list.forEach(function (p, i) {
          var m = L.marker([p.lat, p.lng], { icon: icon(pinHtml(CATS[p.cat].color, i + 1), 26, 26) }).addTo(map).bindPopup(popupHtml(p));
          m.on('click', function () { onClick(p); });
          ms[p.id] = m;
        });
      },
      openInfo: function (p) { if (ms[p.id]) ms[p.id].openPopup(); },
      zoomTo: function (pt, z) { map.setView(pt, z); },
      fit: function (pts) { if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 }); },
      route: function (pts) { this.clearRoute(); line = L.polyline(pts, { color: '#b5524a', weight: 4, dashArray: '8 8' }).addTo(map); },
      clearRoute: function () { if (line) { map.removeLayer(line); line = null; } },
      setUser: function (pt) {
        if (userMk) map.removeLayer(userMk);
        userMk = L.circleMarker(pt, { radius: 8, color: '#1a73e8', fillOpacity: .9 }).addTo(map).bindPopup('현재 위치');
      }
    };
  }

  function createKakao() {
    var km = kakao.maps, ovs = {}, line = null, userOv = null, iw = null;
    var map = new km.Map($('map'), { center: new km.LatLng(CFG.mapCenter[0], CFG.mapCenter[1]), level: 9 });
    map.addControl(new km.ZoomControl(), km.ControlPosition.RIGHT);
    function ll(pt) { return new km.LatLng(pt[0], pt[1]); }
    function pinEl(color, label, cls, onClick) {
      var d = document.createElement('div');
      d.innerHTML = pinHtml(color, label, cls);
      var el = d.firstChild; el.style.cursor = 'pointer';
      if (onClick) el.addEventListener('click', onClick);
      return el;
    }
    function info(pt, html) {
      if (iw) iw.close();
      iw = new km.InfoWindow({ position: ll(pt), content: html, removable: true });
      iw.open(map);
    }
    if (hasVenue) {
      new km.CustomOverlay({ map: map, position: ll(venuePt()), yAnchor: 1, zIndex: 5,
        content: pinEl('#e0a800', '예', 'venue', function () { info(venuePt(), '<div style="padding:6px 10px"><b>' + esc(V.name) + '</b><br><span style="font-size:12px;color:#777">' + esc(V.address) + '</span></div>'); }) });
    }
    return {
      name: 'kakao', relayout: function () { map.relayout(); },
      setMarkers: function (list, onClick) {
        Object.keys(ovs).forEach(function (k) { ovs[k].setMap(null); });
        ovs = {};
        list.forEach(function (p, i) {
          ovs[p.id] = new km.CustomOverlay({ map: map, position: ll([p.lat, p.lng]), yAnchor: 1,
            content: pinEl(CATS[p.cat].color, i + 1, '', function () { onClick(p); }) });
        });
        this._list = list;
      },
      openInfo: function (p) { info([p.lat, p.lng], popupHtml(p)); },
      zoomTo: function (pt, z) { map.setCenter(ll(pt)); map.setLevel(Math.max(1, 19 - z)); },
      fit: function (pts) {
        if (!pts.length) return;
        var b = new km.LatLngBounds();
        pts.forEach(function (pt) { b.extend(ll(pt)); });
        map.setBounds(b, 40, 40, 40, 40);
      },
      route: function (pts) {
        this.clearRoute();
        line = new km.Polyline({ map: map, path: pts.map(ll), strokeWeight: 4, strokeColor: '#b5524a', strokeOpacity: .9, strokeStyle: 'shortdash' });
      },
      clearRoute: function () { if (line) { line.setMap(null); line = null; } },
      setUser: function (pt) {
        if (userOv) userOv.setMap(null);
        var d = document.createElement('div'); d.className = 'me';
        userOv = new km.CustomOverlay({ map: map, position: ll(pt), content: d, yAnchor: .5, xAnchor: .5 });
      }
    };
  }

  function startMap() {
    function useLeaflet(msg) {
      var el = $('map'); el.innerHTML = ''; el.className = '';
      A = createLeaflet();
      if (window.console) console.warn(msg);
      $('mapNote').textContent = '임시 지도로 표시 중이에요.';
      $('mapCredit').textContent = '지도: OpenStreetMap contributors';
      afterMapReady();
    }
    if (CFG.kakaoKey) {
      var ks = document.createElement('script');
      ks.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(CFG.kakaoKey) + '&autoload=false';
      ks.onload = function () {
        try {
          kakao.maps.load(function () {
            try {
              A = createKakao();
              $('mapNote').textContent = '';
              $('mapCredit').textContent = '지도: Kakao Map';
              afterMapReady();
            } catch (e) { useLeaflet('카카오맵을 불러오지 못해 임시 지도를 표시합니다.'); }
          });
        } catch (e) { useLeaflet('카카오맵을 불러오지 못해 임시 지도를 표시합니다.'); }
      };
      ks.onerror = function () { useLeaflet('카카오맵을 불러오지 못해 임시 지도를 표시합니다. (키·도메인 등록을 확인하세요)'); };
      document.head.appendChild(ks);
      return;
    }
    if (!CFG.naverKey) { useLeaflet('지도 키(카카오/네이버)가 아직 설정되지 않아 임시 지도를 표시합니다.'); return; }

    var failed = false;
    window.navermap_authFailure = function () { if (!failed) { failed = true; useLeaflet('네이버 지도 인증에 실패해 임시 지도를 표시합니다. (등록한 서비스 URL과 현재 주소가 같은지 확인)'); } };
    var s = document.createElement('script');
    s.src = 'https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=' + encodeURIComponent(CFG.naverKey);
    s.onload = function () {
      if (failed) return;
      try {
        A = createNaver();
        $('mapNote').textContent = '';
        $('mapCredit').textContent = '지도: NAVER Maps';
        afterMapReady();
      } catch (e) { failed = true; useLeaflet('네이버 지도를 불러오지 못해 임시 지도를 표시합니다.'); }
    };
    s.onerror = function () { if (!failed) { failed = true; useLeaflet('네이버 지도를 불러오지 못해 임시 지도를 표시합니다.'); } };
    document.head.appendChild(s);
  }

  /* ============================================================
   * 모바일 UI: 탭(홈/지도/Top10/코스), 대시보드, 상세 시트
   * ============================================================ */
  var VIEWS = ['home', 'map', 'top', 'course'];
  var mapStarted = false, waiting = [];
  var HOWTO = {
    train: ['동대구역 하차 → 지하철 1호선(안심 방면)', '해안역에서 도보 약 4~5분'],
    car: ['무료 주차 가능 (약 1,200대 규모로 소개)', '셔틀버스 운행 시간은 호텔에 문의'],
    metro: ['1호선 해안역에서 도보 약 4~5분', '출구·소요시간은 길찾기 앱에서 확인']
  };
  var WCODE = { 0: '맑음', 1: '대체로 맑음', 2: '구름 조금', 3: '흐림', 45: '안개', 48: '안개', 51: '이슬비', 53: '이슬비', 55: '이슬비', 61: '비', 63: '비', 65: '강한 비', 71: '눈', 73: '눈', 75: '눈', 80: '소나기', 81: '소나기', 82: '강한 소나기', 95: '뇌우' };

  function oneLine(d) { var i = d.indexOf('. '); return i > 0 ? d.slice(0, i + 1) : d; }
  function minText(m) { return m >= 60 ? Math.floor(m / 60) + '시간' + (m % 60 ? ' ' + m % 60 + '분' : '') : m + '분'; }
  function whenMap(fn) { if (A) fn(); else { waiting.push(fn); ensureMap(); } }
  function ensureMap() { if (!mapStarted) { mapStarted = true; startMap(); } }
  function afterMapReady() {
    render(true);
    var q = waiting.splice(0); q.forEach(function (f) { f(); });
  }

  function showView(n, opts) {
    VIEWS.forEach(function (v) { $('v-' + v).hidden = v !== n; });
    var bs = document.querySelectorAll('.bottom button');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-go') === n);
    window.scrollTo(0, 0);
    if (n === 'map') {
      if (opts && opts.cat) { state.cat = opts.cat; $('selCat').value = opts.cat; render(false); }
      ensureMap();
      if (A) setTimeout(function () { A.relayout(); render(true); }, 60);
    }
  }

  /* ---------- 홈 (대시보드) ---------- */
  function avgScore(p) { return p.a.reduce(function (x, y) { return x + y; }, 0) / p.a.length; }

  /* 카카오지하철은 공식 앱 실행 주소가 공개돼 있지 않아 스토어 페이지로 연결합니다(설치돼 있으면 '열기'). */
  function subwayUrl() {
    return /iPhone|iPad|iPod/i.test(navigator.userAgent)
      ? 'https://apps.apple.com/kr/app/id1095533900'
      : 'https://play.google.com/store/apps/details?id=com.kakao.subway';
  }
  function renderHome() {
    var d0 = new Date(CFG.date), diff = Math.ceil((d0 - new Date()) / 86400000);
    var days = ['일', '월', '화', '수', '목', '금', '토'];
    $('names').textContent = CFG.groom + ' ♥ ' + CFG.bride;
    $('heroDate').textContent = d0.getFullYear() + '.' + String(d0.getMonth() + 1).padStart(2, '0') + '.' + String(d0.getDate()).padStart(2, '0') + ' ' + days[d0.getDay()] + ' ' + CFG.time;
    $('heroVenue').textContent = V.name;
    $('dday').textContent = diff > 0 ? 'D-' + diff : (diff === 0 ? 'D-DAY' : '감사합니다');
    $('topDday').textContent = $('dday').textContent;

    var q = encodeURIComponent(V.name);
    var to = 'https://map.kakao.com/link/to/' + encodeURIComponent(V.name) + ',' + V.lat + ',' + V.lng;
    var h = '<a class="btn primary" href="' + to + '" target="_blank" rel="noopener">카카오맵 길찾기</a>' +
            '<a class="btn" href="https://map.naver.com/p/search/' + q + '" target="_blank" rel="noopener">네이버</a>' +
            '<a class="btn" href="tmap://search?name=' + q + '">T맵</a>' +
            '<a class="btn" href="' + subwayUrl() + '" target="_blank" rel="noopener">카카오지하철</a>';
    $('quick').innerHTML = h;

    setHowto('train');

    $('shortcuts').innerHTML = Object.keys(CATS).map(function (k) {
      var n = PLACES.filter(function (p) { return p.cat === k; }).length;
      return '<button class="tile" data-go="map" data-cat="' + k + '" type="button" style="--c:' + CATS[k].color + '"><b>' + CATS[k].label + '</b><span>' + n + '곳</span></button>';
    }).join('');

    var near = PLACES.filter(function (p) { return p.min && !p.unverified; }).sort(function (a, b) { return a.min - b.min; }).slice(0, 3);
    $('nearList').innerHTML = near.map(function (p) { return row(p, null); }).join('');

    var top3 = PLACES.filter(function (p) { return !p.unverified; }).sort(function (a, b) { return avgScore(b) - avgScore(a); }).slice(0, 3);
    $('topPreview').innerHTML = top3.map(function (p, i) { return row(p, i + 1); }).join('');

    $('courseScroll').innerHTML = COURSES.map(function (c) {
      return '<button class="ccard" data-course="' + c.id + '" type="button"><b>' + esc(c.title) + '</b><span>' + c.stops.length + '곳 · 지도로 보기</span></button>';
    }).join('');

    var chips = TASTES.map(function (t) { return '<span class="chip" title="' + esc(t.note) + '">' + esc(t.name) + '</span>'; }).join('');
    $('tasteChips').innerHTML = chips + chips;
    updateFavCount();
  }
  function setHowto(k) {
    var bs = document.querySelectorAll('[data-howto]');
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-howto') === k);
    $('howtoBody').innerHTML = HOWTO[k].map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('');
  }
  function updateFavCount() { $('favCount').textContent = favs.length + '곳'; }

  function loadWeather() {
    if (!window.fetch) { $('wxBox').hidden = true; return; }
    fetch('https://api.open-meteo.com/v1/forecast?latitude=35.87&longitude=128.6&current=temperature_2m,weather_code&timezone=Asia%2FSeoul')
      .then(function (r) { return r.json(); })
      .then(function (d) { $('wxTemp').textContent = Math.round(d.current.temperature_2m) + '°'; $('wxDesc').textContent = WCODE[d.current.weather_code] || ''; })
      .catch(function () { $('wxBox').hidden = true; });
  }

  /* ---------- 사진: data.js의 PHOTOS[id]가 있으면 표시, 없으면 색 배경 ---------- */
  function photoHtml(p, cls) {
    var c = CATS[p.cat].color;
    var src = PHOTOS[p.id];
    return '<div class="' + cls + '" style="background:linear-gradient(135deg,' + c + 'dd,' + c + '66)">' +
      '<span class="ph-name">' + esc(cleanName(p)) + '</span>' +
      (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" onerror="this.remove()">' : '') + '</div>';
  }
  function pcard(p, rank) {
    var fav = favs.indexOf(p.id) >= 0;
    var sub = p.menu + (p.min ? ' · 예식장에서 ' + minText(p.min) : '');
    return '<article class="pc" data-open="' + p.id + '" tabindex="0" role="button">' +
      photoHtml(p, 'pc-photo') +
      '<span class="pc-rank">' + rank + '</span>' +
      '<button class="fav pc-fav' + (fav ? ' on' : '') + '" data-fav="' + p.id + '" aria-label="즐겨찾기" type="button">\u2605</button>' +
      '<b class="pc-name">' + esc(p.name) + (p.unverified ? ' <i class="unv">미확인</i>' : '') + '</b>' +
      '<span class="pc-sub">' + esc(sub) + '</span></article>';
  }

  /* ---------- 목록 행 ---------- */
  function row(p, rank) {
    var fav = favs.indexOf(p.id) >= 0;
    var sub = p.menu + (p.min ? ' · 예식장에서 ' + minText(p.min) : '');
    return '<article class="row" data-open="' + p.id + '" tabindex="0" role="button" style="--c:' + CATS[p.cat].color + '">' +
      (rank ? '<span class="rk">' + rank + '</span>' : '') +
      '<div class="row-main"><b>' + esc(p.name) + (p.unverified ? ' <i class="unv">미확인</i>' : '') + '</b><span class="sub">' + esc(sub) + '</span></div>' +
      '<button class="fav' + (fav ? ' on' : '') + '" data-fav="' + p.id + '" aria-label="즐겨찾기" type="button">★</button></article>';
  }

  /* ---------- 지도 탭: 필터/목록 ---------- */
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var res = PLACES.filter(function (p) {
      if (state.cat === 'fav') { if (favs.indexOf(p.id) < 0) return false; }
      else if (state.cat !== 'all' && p.cat !== state.cat) return false;
      if (!q) return true;
      return (p.name + ' ' + p.area + ' ' + p.menu + ' ' + p.tags.join(' ') + ' ' + CATS[p.cat].label).toLowerCase().indexOf(q) >= 0;
    });
    if (state.sort === 'venue') res.sort(function (a, b) { return (a.min || 999) - (b.min || 999); });
    else if (state.sort === 'user' && state.user) res.sort(function (a, b) { return dist(state.user, [a.lat, a.lng]) - dist(state.user, [b.lat, b.lng]); });
    return res;
  }
  function setTopH() {
    var t = document.querySelector('.top');
    if (t) document.documentElement.style.setProperty('--topH', t.offsetHeight + 'px');
  }
  window.addEventListener('resize', setTopH);
  function setTopH() {
    var t = document.querySelector('.top');
    if (t) document.documentElement.style.setProperty('--topH', t.offsetHeight + 'px');
  }
  window.addEventListener('resize', setTopH);
  setTopH();

  function render(fit) {
    setTopH();
    var list = filtered();
    $('listTitle').textContent = list.length + '곳';
    var all = !state.cat || state.cat === 'all';
    if (!list.length) {
      $('list').innerHTML = '<p class="empty">조건에 맞는 곳이 없어요.</p>';
    } else if (all) {
      $('list').innerHTML = Object.keys(CATS).map(function (k) {
        var items = list.filter(function (p) { return p.cat === k; });
        if (!items.length) return '';
        return '<section class="tier"><h3 class="tier-h" style="--c:' + CATS[k].color + '">' + CATS[k].label + ' <small>' + items.length + '</small></h3>' +
          '<div class="carousel">' + items.map(function (p, i) { return pcard(p, i + 1); }).join('') + '</div></section>';
      }).join('');
    } else {
      $('list').innerHTML = '<div class="carousel">' + list.map(function (p, i) { return pcard(p, i + 1); }).join('') + '</div>';
    }
    if (A) {
      A.setMarkers(list, function (p) { openModal(p.id); });
      if (fit) {
        var pts = list.map(function (p) { return [p.lat, p.lng]; });
        if (hasVenue) pts.push(venuePt());
        A.fit(pts);
      }
    }
  }

  /* ---------- 상세 시트 ---------- */
  function openModal(id) {
    var p = byId(id); if (!p) return;
    state.current = id;
    var c = CATS[p.cat].color;
    var photo = photoHtml(p, 'photo');
    var fav = favs.indexOf(id) >= 0;
    var venueRow = p.min
      ? '<b>' + minText(p.min) + '</b>' + (p.km ? ' · ' + p.km + 'km' : '') + ' <span class="meta">대중교통 (카카오맵 기준)</span>'
      : (hasVenue ? '직선 약 <b>' + dist(venuePt(), [p.lat, p.lng]).toFixed(1) + 'km</b>' : '');
    var s = encodeURIComponent(V.name), e = encodeURIComponent(cleanName(p));
    $('mBody').innerHTML = photo +
      '<div class="m-pad">' +
      '<div class="m-head"><h3 id="mTitle">' + esc(p.name) + '</h3><button class="fav' + (fav ? ' on' : '') + '" data-fav="' + id + '" aria-label="즐겨찾기" type="button">★</button></div>' +
      '<p class="m-sub"><span class="badge" style="background:' + c + '">' + CATS[p.cat].label + '</span> ' + esc(p.area) + '</p>' +
      (p.unverified ? '<p class="warn">카카오맵에서 확인되지 않은 곳이에요. 방문 전 꼭 확인해 주세요.</p>' : '') +
      '<p class="m-desc">' + esc(oneLine(p.desc)) + '</p>' +
      '<dl class="info"><dt>대표 메뉴</dt><dd>' + esc(p.menu) + '</dd>' +
      '<dt>영업</dt><dd>' + (HOURS[id] ? esc(HOURS[id]) : '<span class="meta">카카오맵에서 확인해 주세요</span>') + '</dd>' +
      '<dt>예식장에서</dt><dd>' + venueRow + '</dd></dl>' +
      '<div class="actions">' +
        '<a class="btn primary" href="https://map.kakao.com/?sName=' + s + '&eName=' + e + '" target="_blank" rel="noopener">예식장에서 길찾기</a>' +
        '<a class="btn" href="' + (p.kplace || ('https://map.kakao.com/link/search/' + q2(p))) + '" target="_blank" rel="noopener">카카오맵</a>' +
        '<a class="btn" href="https://map.naver.com/p/search/' + q2(p) + '" target="_blank" rel="noopener">네이버</a>' +
        '<a class="btn" href="tmap://search?name=' + q2(p) + '">T맵</a>' +
        '<a class="btn" href="https://search.naver.com/search.naver?where=image&query=' + q2(p) + '" target="_blank" rel="noopener">사진</a>' +
        '<button class="btn" id="mShow" type="button">지도에서 보기</button>' +
      '</div></div>';
    $('modal').hidden = false;
    document.body.classList.add('noscroll');
  }
  function closeModal() { $('modal').hidden = true; document.body.classList.remove('noscroll'); }

  function showOnMap(id) {
    var p = byId(id); if (!p) return;
    closeModal(); showView('map');
    whenMap(function () {
      A.relayout();
      var pts = [[p.lat, p.lng]];
      if (hasVenue) { pts.unshift(venuePt()); A.route(pts); A.fit(pts); } else { A.clearRoute(); A.zoomTo([p.lat, p.lng], 16); }
      setTimeout(function () { A.openInfo(p); }, 350);
    });
  }

  /* ---------- Top 10 ---------- */
  function buildSelects() {
    var opts = '<option value="all">전체</option>' + Object.keys(CATS).map(function (k) { return '<option value="' + k + '">' + CATS[k].label + '</option>'; }).join('');
    $('selCat').innerHTML = opts + '<option value="fav">즐겨찾기</option>';
    $('selTopCat').innerHTML = opts;
  }
  function buildTop() {
    var idx = SEG_INDEX[$('selGender').value + $('selAge').value];
    var cat = $('selTopCat').value;
    var rows = PLACES.filter(function (p) { return cat === 'all' || p.cat === cat; })
      .map(function (p, o) { return { p: p, s: p.a[idx], o: o }; })
      .sort(function (x, y) { return y.s - x.s || x.o - y.o; }).slice(0, 10);
    $('topList').innerHTML = rows.map(function (r, i) {
      return '<li class="trow" data-open="' + r.p.id + '" tabindex="0" style="--c:' + CATS[r.p.cat].color + '"><span class="rk' + (i < 3 ? ' hi' : '') + '">' + (i + 1) + '</span>' +
        '<div class="row-main"><b>' + esc(r.p.name) + '</b><span class="sub">' + CATS[r.p.cat].label + ' · ' + esc(r.p.menu) + '</span>' +
        '<div class="bar"><i style="width:' + (r.s * 10) + '%"></i></div></div></li>';
    }).join('');
  }

  /* ---------- 코스 ---------- */
  function buildCourses() {
    $('courseList').innerHTML = COURSES.map(function (c) {
      return '<article class="course"><h3>' + esc(c.title) + '</h3><p class="meta">' + esc(c.desc) + '</p><ol>' +
        c.stops.map(function (id) { var p = byId(id); return '<li data-open="' + id + '">' + (p ? esc(p.name) : '') + '</li>'; }).join('') +
        '</ol><button class="btn primary" data-course="' + c.id + '" type="button">지도에서 동선 보기</button></article>';
    }).join('');
  }
  function runCourse(id) {
    var c = COURSES.filter(function (x) { return x.id === id; })[0]; if (!c) return;
    state.cat = 'all'; state.q = ''; $('selCat').value = 'all'; $('q').value = '';
    showView('map');
    whenMap(function () {
      A.relayout(); render(false);
      var pts = c.stops.map(function (s) { var p = byId(s); return [p.lat, p.lng]; });
      A.route(pts); A.fit(pts);
    });
  }
  function pick() {
    var pool = PLACES.filter(function (p) { return p.cat === 'food' && !p.unverified; });
    openModal(pool[Math.floor(Math.random() * pool.length)].id);
  }

  /* ---------- 이벤트 ---------- */
  function bindEvents() {
    $('selCat').addEventListener('change', function (e) { state.cat = e.target.value; render(true); });
    $('selSort').addEventListener('change', function (e) {
      var v = e.target.value;
      if (v === 'user' && !state.user) {
        if (!navigator.geolocation) { alert('위치 기능을 지원하지 않는 브라우저예요.'); e.target.value = 'default'; return; }
        navigator.geolocation.getCurrentPosition(function (pos) {
          state.user = [pos.coords.latitude, pos.coords.longitude]; state.sort = 'user'; if (A) A.setUser(state.user); render(false);
        }, function () { alert('위치 권한이 필요해요.'); e.target.value = 'default'; state.sort = 'default'; });
        return;
      }
      state.sort = v; render(false);
    });
    $('q').addEventListener('input', function (e) { state.q = e.target.value; render(true); });
    ['selAge', 'selGender', 'selTopCat'].forEach(function (id) { $(id).addEventListener('change', buildTop); });
    $('pickBtn').addEventListener('click', pick);

    document.addEventListener('click', function (e) {
      var t = e.target;
      var fav = t.getAttribute && t.getAttribute('data-fav');
      if (fav) {
        e.stopPropagation();
        var i = favs.indexOf(fav);
        if (i >= 0) favs.splice(i, 1); else favs.push(fav);
        saveFavs(); updateFavCount();
        var all = document.querySelectorAll('[data-fav="' + fav + '"]');
        for (var j = 0; j < all.length; j++) all[j].classList.toggle('on', favs.indexOf(fav) >= 0);
        if (state.cat === 'fav' && view_() === 'map') render(false);
        return;
      }
      if (t.id === 'mClose' || t.id === 'modal') { closeModal(); return; }
      if (t.id === 'mShow') { showOnMap(state.current); return; }
      var how = t.closest && t.closest('[data-howto]');
      if (how) { setHowto(how.getAttribute('data-howto')); return; }
      var course = t.closest && t.closest('[data-course]');
      if (course) { runCourse(course.getAttribute('data-course')); return; }
      var go = t.closest && t.closest('[data-go]');
      if (go) { showView(go.getAttribute('data-go'), { cat: go.getAttribute('data-cat') }); return; }
      var op = t.closest && t.closest('[data-open]');
      if (op) openModal(op.getAttribute('data-open'));
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
      if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('data-open')) { e.preventDefault(); openModal(e.target.getAttribute('data-open')); }
    });
  }
  function view_() { for (var i = 0; i < VIEWS.length; i++) if (!$('v-' + VIEWS[i]).hidden) return VIEWS[i]; return 'home'; }

  /* ---------- 시작 ---------- */
  buildSelects(); renderHome(); buildTop(); buildCourses(); bindEvents(); loadWeather();
  render(false);
})();
