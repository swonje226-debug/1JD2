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

  /* ---------- 헤더 / 예식 정보 ---------- */
  function initHeader() {
    $('names').textContent = CFG.groom + ' ♥ ' + CFG.bride;
    $('dateLabel').textContent = CFG.dateLabel + ' ' + CFG.time;
    var diff = Math.ceil((new Date(CFG.date) - new Date()) / 86400000);
    $('dday').textContent = diff > 0 ? 'D-' + diff : (diff === 0 ? 'D-DAY' : '감사합니다');
    $('venueName').textContent = V.name;
    $('venueAddr').textContent = V.address;
    $('venueTime').textContent = '일시: ' + CFG.dateLabel + ' ' + CFG.time;
    $('venueParking').textContent = '주차/셔틀: ' + V.parking;
    var q = encodeURIComponent(V.name);
    var h = '<a class="btn small" href="' + (V.kakaoPlace || ('https://map.kakao.com/link/search/' + q)) + '" target="_blank" rel="noopener">카카오맵</a>' +
            '<a class="btn small" href="https://map.naver.com/p/search/' + q + '" target="_blank" rel="noopener">네이버지도</a>' +
            '<a class="btn small" href="tmap://search?name=' + q + '">T맵</a>';
    if (V.phone) h += '<a class="btn small ghost" href="tel:' + esc(V.phone) + '">전화 ' + esc(V.phone) + '</a>';
    $('venueLinks').innerHTML = h;
  }

  var WCODE = { 0: '맑음', 1: '대체로 맑음', 2: '구름 조금', 3: '흐림', 45: '안개', 48: '안개', 51: '이슬비', 53: '이슬비', 55: '이슬비', 61: '비', 63: '비', 65: '강한 비', 71: '눈', 73: '눈', 75: '눈', 80: '소나기', 81: '소나기', 82: '강한 소나기', 95: '뇌우' };
  function loadWeather() {
    if (!window.fetch) return;
    fetch('https://api.open-meteo.com/v1/forecast?latitude=35.87&longitude=128.6&current=temperature_2m,weather_code&timezone=Asia%2FSeoul')
      .then(function (r) { return r.json(); })
      .then(function (d) { $('weather').textContent = '지금 대구: ' + Math.round(d.current.temperature_2m) + '°C, ' + (WCODE[d.current.weather_code] || ''); })
      .catch(function () { /* 선택 기능 */ });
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
      var vm = new nm.Marker({ position: ll(venuePt()), map: map, icon: { content: pinHtml('#e0a800', '예', 'venue'), anchor: new nm.Point(16, 32) } });
      nm.Event.addListener(vm, 'click', function () { iw.setContent('<div style="padding:6px 8px"><b>' + esc(V.name) + '</b><br><span style="font-size:12px;color:#777">' + esc(V.address) + '</span></div>'); iw.open(map, vm); });
    }
    return {
      name: 'naver',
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
      name: 'leaflet',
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
      name: 'kakao',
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
      $('mapNote').textContent = msg + ' 핀은 동네 단위의 대략적 위치가 많으니, 정확한 위치와 길찾기는 카드 안의 카카오맵/네이버지도/T맵 버튼을 이용해 주세요.';
      $('mapCredit').textContent = '지도: OpenStreetMap contributors, Leaflet';
      afterMapReady();
    }
    var NOTE = ' 카드 안의 카카오맵/네이버지도/T맵 버튼으로 정확한 위치와 길찾기를 확인하세요.';
    if (CFG.kakaoKey) {
      var ks = document.createElement('script');
      ks.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(CFG.kakaoKey) + '&autoload=false';
      ks.onload = function () {
        try {
          kakao.maps.load(function () {
            try {
              A = createKakao();
              $('mapNote').textContent = '지도: 카카오맵.' + NOTE;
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
        $('mapNote').textContent = '핀은 동네 단위의 대략적 위치가 많으니, 정확한 위치와 길찾기는 카드 안의 카카오맵/네이버지도/T맵 버튼을 이용해 주세요.';
        $('mapCredit').textContent = '지도: NAVER Maps';
        afterMapReady();
      } catch (e) { failed = true; useLeaflet('네이버 지도를 불러오지 못해 임시 지도를 표시합니다.'); }
    };
    s.onerror = function () { if (!failed) { failed = true; useLeaflet('네이버 지도를 불러오지 못해 임시 지도를 표시합니다.'); } };
    document.head.appendChild(s);
  }

  /* ---------- 목록 / 필터 ---------- */
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var res = PLACES.filter(function (p) {
      if (state.cat === 'fav') { if (favs.indexOf(p.id) < 0) return false; }
      else if (state.cat !== 'all' && p.cat !== state.cat) return false;
      if (!q) return true;
      var hay = (p.name + ' ' + p.area + ' ' + p.menu + ' ' + p.tags.join(' ') + ' ' + CATS[p.cat].label + ' ' + p.desc).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    if (state.sort === 'venue' && hasVenue) {
      res.sort(function (a, b) { return dist(venuePt(), [a.lat, a.lng]) - dist(venuePt(), [b.lat, b.lng]); });
    } else if (state.sort === 'user' && state.user) {
      res.sort(function (a, b) { return dist(state.user, [a.lat, a.lng]) - dist(state.user, [b.lat, b.lng]); });
    }
    return res;
  }

  function distText(p) {
    var t = [];
    if (p.min) t.push('예식장에서 대중교통 약 ' + p.min + '분');
    else if (hasVenue) t.push('예식장에서 직선 약 ' + dist(venuePt(), [p.lat, p.lng]).toFixed(1) + 'km');
    if (state.user) t.push('내 위치에서 약 ' + dist(state.user, [p.lat, p.lng]).toFixed(1) + 'km');
    return t.join(' · ');
  }

  function card(p, idx) {
    var fav = favs.indexOf(p.id) >= 0;
    return '<article class="place" data-open="' + p.id + '" tabindex="0" role="button" aria-label="' + esc(p.name) + ' 상세 보기">' +
      '<div class="place-head"><h4>' + idx + '. ' + esc(p.name) + '</h4>' +
      '<button class="fav' + (fav ? ' on' : '') + '" data-fav="' + p.id + '" aria-label="즐겨찾기" type="button">★</button></div>' +
      '<div><span class="badge" style="background:' + CATS[p.cat].color + '">' + CATS[p.cat].label + '</span><span class="meta">' + esc(p.area) + '</span>' + (p.unverified ? '<span class="badge warnb">카카오맵 미확인</span>' : '') + '</div>' +
      '<p class="clamp">' + esc(p.desc) + '</p>' +
      '<p class="meta">대표: ' + esc(p.menu) + '</p>' +
      (distText(p) ? '<p class="meta">' + distText(p) + '</p>' : '') +
      '<span class="more">자세히 보기 &rsaquo;</span></article>';
  }

  function render(fit) {
    var list = filtered();
    var label = state.cat === 'all' ? '전체' : (state.cat === 'fav' ? '즐겨찾기' : CATS[state.cat].label);
    $('listTitle').textContent = label + ' (' + list.length + '곳) · 카드를 누르면 상세 정보가 열립니다';
    $('list').innerHTML = list.length ? list.map(function (p, i) { return card(p, i + 1); }).join('') : '<p class="empty">조건에 맞는 장소가 없습니다.</p>';
    if (A) {
      A.setMarkers(list, function (p) { openModal(p.id); });
      if (fit) {
        var pts = list.map(function (p) { return [p.lat, p.lng]; });
        if (hasVenue) pts.push(venuePt());
        A.fit(pts);
      }
    }
  }

  /* ---------- 상세 모달: 예식장에서 가는 길 · 영업정보 · 대표 메뉴 · 사진 ---------- */
  function openModal(id) {
    var p = byId(id); if (!p) return;
    state.current = id;
    var photo = PHOTOS[id]
      ? '<img class="photo" src="' + esc(PHOTOS[id]) + '" alt="' + esc(p.name) + ' 사진" onerror="this.style.display=\'none\'">'
      : '<div class="photo ph" style="background:linear-gradient(135deg,' + CATS[p.cat].color + 'cc,' + CATS[p.cat].color + '55)"><span>' + esc(cleanName(p)) + '</span></div>';
    var photoLinks = '<a href="https://search.naver.com/search.naver?where=image&query=' + q2(p) + '" target="_blank" rel="noopener">네이버 이미지</a>' +
                     '<a href="https://map.kakao.com/link/search/' + q2(p) + '" target="_blank" rel="noopener">카카오맵 사진·후기</a>';
    var dtext = '';
    if (p.min) dtext = '대중교통 약 <b>' + (p.min >= 60 ? Math.floor(p.min / 60) + '시간 ' + (p.min % 60 ? p.min % 60 + '분' : '') : p.min + '분') + '</b>' + (p.km ? ' · 약 ' + p.km + 'km' : '') + ' <span class="meta">(카카오맵 기준, 조회일 2026-12-08. 시간대에 따라 달라집니다)</span>';
    else if (hasVenue) dtext = '예식장에서 직선거리 약 <b>' + dist(venuePt(), [p.lat, p.lng]).toFixed(1) + 'km</b> <span class="meta">(위치가 대략적이라 오차가 있습니다)</span>';
    var warn = p.unverified ? '<p class="warn">카카오맵 검색에서 확인되지 않은 장소입니다. 폐업·이전·상호 변경 가능성이 있으니 방문 전 꼭 확인해 주세요.</p>' : '';
    var fav = favs.indexOf(id) >= 0;
    $('mBody').innerHTML =
      photo +
      '<div class="m-links">' + photoLinks + '</div>' +
      '<div class="m-head"><h3 id="mTitle">' + esc(p.name) + '</h3><button class="fav' + (fav ? ' on' : '') + '" data-fav="' + id + '" aria-label="즐겨찾기" type="button">★</button></div>' +
      '<div><span class="badge" style="background:' + CATS[p.cat].color + '">' + CATS[p.cat].label + '</span>' +
      p.tags.map(function (t) { return '<span class="tag">' + esc(t) + '</span>'; }).join('') + '</div>' +
      warn + '<p>' + esc(p.desc) + '</p>' +
      '<dl class="info">' +
        '<dt>대표 메뉴</dt><dd>' + esc(p.menu) + '</dd>' +
        '<dt>영업 정보</dt><dd>' + (HOURS[id] ? esc(HOURS[id]) : '확인된 정보가 없습니다. 아래 카카오맵/네이버지도에서 오픈 시간·휴무일을 확인해 주세요.') + '</dd>' +
        '<dt>위치</dt><dd>' + esc(p.addr) + (p.approx ? ' <span class="meta">(핀 위치는 대략)</span>' : ' <span class="meta">(카카오맵 확인 좌표)</span>') + '</dd>' +
        '<dt>예식장에서 가는 길</dt><dd>' + dtext + '<div class="btn-row">' + routeLinks(p) + '</div></dd>' +
      '</dl>' +
      '<div class="btn-row"><button class="btn" id="mShow" type="button">지도에서 보기 (예식장과 연결선)</button></div>' +
      '<p class="meta">영업시간·메뉴·가격은 바뀔 수 있습니다. 방문 전 확인해 주세요.</p>';
    $('modal').hidden = false;
    document.body.classList.add('noscroll');
  }
  function closeModal() { $('modal').hidden = true; document.body.classList.remove('noscroll'); }

  function showOnMap(id) {
    var p = byId(id); if (!p || !A) return;
    closeModal();
    var pts = [[p.lat, p.lng]];
    if (hasVenue) { pts.unshift(venuePt()); A.route(pts); } else A.clearRoute();
    $('map-section').scrollIntoView({ behavior: 'smooth' });
    if (hasVenue) A.fit(pts); else A.zoomTo([p.lat, p.lng], 16);
    setTimeout(function () { A.openInfo(p); }, 400);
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
      return '<li data-open="' + r.p.id + '" tabindex="0"><span class="rank">' + (i + 1) + '</span><div class="top-body"><b>' + esc(r.p.name) + '</b>' +
        '<small>' + CATS[r.p.cat].label + ' · ' + esc(r.p.area) + ' · ' + esc(r.p.menu) + '</small>' +
        '<div class="bar"><i style="width:' + (r.s * 10) + '%"></i></div></div></li>';
    }).join('');
  }

  /* ---------- 코스 / 랜덤 / 10미 ---------- */
  function buildCourses() {
    $('courseGrid').innerHTML = COURSES.map(function (c) {
      return '<button class="course" data-course="' + c.id + '" type="button"><b>' + esc(c.title) + '</b><small>' + esc(c.desc) + '</small><ol>' +
        c.stops.map(function (id) { var p = byId(id); return '<li>' + (p ? esc(p.name) : '') + '</li>'; }).join('') + '</ol></button>';
    }).join('');
  }
  function runCourse(id) {
    var c = COURSES.filter(function (x) { return x.id === id; })[0]; if (!c || !A) return;
    var cs = document.querySelectorAll('.course.on'); for (var i = 0; i < cs.length; i++) cs[i].classList.remove('on');
    var el = document.querySelector('[data-course="' + id + '"]'); if (el) el.classList.add('on');
    state.cat = 'all'; state.q = ''; $('selCat').value = 'all'; $('q').value = ''; render(false);
    var pts = c.stops.map(function (s) { var p = byId(s); return [p.lat, p.lng]; });
    A.route(pts);
    $('map-section').scrollIntoView({ behavior: 'smooth' });
    A.fit(pts);
  }
  function pick(cat) {
    var pool = PLACES.filter(function (p) { return p.cat === cat; });
    var p = pool[Math.floor(Math.random() * pool.length)];
    $('pickResult').innerHTML = '<div class="place" data-open="' + p.id + '" tabindex="0" role="button"><h4>' + esc(p.name) + '</h4><p class="meta">' + esc(p.area) + '</p><p>' + esc(p.desc) + '</p><span class="more">자세히 보기 &rsaquo;</span></div>';
  }
  function buildTastes() {
    $('tasteGrid').innerHTML = TASTES.map(function (t, i) { return '<li><b>' + (i + 1) + '. ' + esc(t.name) + '</b><small>' + esc(t.note) + '</small></li>'; }).join('');
  }

  /* ---------- 이벤트 ---------- */
  function bindEvents() {
    $('selCat').addEventListener('change', function (e) { state.cat = e.target.value; render(true); });
    $('selSort').addEventListener('change', function (e) {
      var v = e.target.value;
      if (v === 'user' && !state.user) {
        if (!navigator.geolocation) { alert('이 브라우저는 위치 기능을 지원하지 않습니다.'); e.target.value = 'default'; return; }
        navigator.geolocation.getCurrentPosition(function (pos) {
          state.user = [pos.coords.latitude, pos.coords.longitude]; state.sort = 'user'; if (A) A.setUser(state.user); render(false);
        }, function () { alert('위치 권한이 필요합니다. (https 주소에서만 동작합니다)'); e.target.value = 'default'; state.sort = 'default'; });
        return;
      }
      state.sort = v; render(false);
    });
    $('q').addEventListener('input', function (e) { state.q = e.target.value; render(true); });
    ['selAge', 'selGender', 'selTopCat'].forEach(function (id) { $(id).addEventListener('change', buildTop); });

    document.addEventListener('click', function (e) {
      var t = e.target;
      var fav = t.getAttribute && t.getAttribute('data-fav');
      if (fav) {
        e.stopPropagation();
        var i = favs.indexOf(fav);
        if (i >= 0) favs.splice(i, 1); else favs.push(fav);
        saveFavs(); t.classList.toggle('on');
        if (state.cat === 'fav') render(false);
        return;
      }
      if (t.id === 'mClose' || t.id === 'modal') { closeModal(); return; }
      if (t.id === 'mShow') { showOnMap(state.current); return; }
      var course = t.closest && t.closest('[data-course]');
      if (course) { runCourse(course.getAttribute('data-course')); return; }
      var op = t.closest && t.closest('[data-open]');
      if (op) openModal(op.getAttribute('data-open'));
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeModal();
      if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute && e.target.getAttribute('data-open')) { e.preventDefault(); openModal(e.target.getAttribute('data-open')); }
    });
    $('pickFood').addEventListener('click', function () { pick('food'); });
    $('pickCafe').addEventListener('click', function () { pick('cafe'); });
    $('pickShop').addEventListener('click', function () { pick('shop'); });
  }

  function afterMapReady() { render(true); }

  /* ---------- 시작 ---------- */
  initHeader(); loadWeather(); buildSelects(); buildTop(); buildCourses(); buildTastes(); bindEvents();
  render(false);
  startMap();
})();
