/** The house of the first screen, seen from inside. The light comes from the left. Its colors are in `styles.css`. */
export const house = (label: string): string => `
<svg class="house" viewBox="0 0 720 560" role="img" aria-label="${label}">
  <circle class="sun" cx="96" cy="118" r="74"/>
  <path class="cloud" d="M560 96c4-26 40-32 52-10 22-10 44 6 40 26H540c-6-10 4-20 20-16z"/>
  <path class="hill far" d="M-1600 476C-1000 430-300 520 0 470C120 400 250 430 380 440s220-50 340-20c200 44 500 20 1200 40v100H-1600z"/>
  <path class="hill" d="M-1600 520c600-34 1200 24 1600-8c160-26 300-22 430-16s210-14 290-6c300 30 700-10 1200 10v60H-1600z"/>

  <g class="tree"><path class="trunk" d="M646 500v-72h12v72z"/><path d="M652 300c40 0 58 40 46 74 18 26-4 66-46 66s-64-40-46-66c-12-34 6-74 46-74z"/><path class="shade" d="M652 300c40 0 58 40 46 74 18 26-4 66-46 66 34-30 32-104 0-140z"/></g>

  <path class="chimney" d="M452 74h44v88h-44z"/><path class="chimney dark" d="M480 74h16v88h-16z"/>
  <path class="wall" d="M112 206h476v300H112z"/>
  <path class="roof" d="M350 48 78 210h544z"/><path class="roof dark" d="M350 48l272 162H350z"/>
  <path class="attic" d="M350 106 214 188h272z"/><circle class="glass" cx="350" cy="156" r="18"/><path class="frame" d="M350 138v36M332 156h36"/>

  <!-- bedroom -->
  <path class="room bed" d="M126 220h218v128H126z"/>
  <path class="beam" d="M150 236h50l84 112H176z"/>
  <path class="glass" d="M150 236h50v56h-50z"/><path class="frame" d="M150 236h50v56h-50zM175 236v56M150 264h50"/>
  <path class="wood" d="M212 292h12v56h-12zM324 312h10v36h-10z"/>
  <path class="linen" d="M222 316h106c4 0 6 3 6 6v16H222z"/><path class="blanket" d="M256 310h72c4 0 6 3 6 8v20h-78z"/><path class="blanket dark" d="M256 326h78v12h-78z"/>
  <path class="linen" d="M226 303h26c4 0 5 4 5 8h-33c0-4 0-8 2-8z"/>
  <path class="lamp" d="M286 220v16l-16 18h34l-16-18v-16z"/>

  <!-- bathroom -->
  <path class="room bath" d="M356 220h218v128H356z"/>
  <path class="tiles" d="M356 252h218M356 284h218M392 220v64M428 220v64M464 220v64M500 220v64M536 220v64"/>
  <circle class="glass" cx="404" cy="260" r="20"/><circle class="frame" cx="404" cy="260" r="20"/>
  <path class="linen" d="M384 298h42l-6 16h-30z"/><path class="metal" d="M398 314h14v34h-14zM402 288h5v10h-5z"/>
  <path class="linen" d="M448 296h12v28h-12zM446 322h38c2 12-6 18-14 19v7h-18v-8c-4-4-6-10-6-18z"/>
  <path class="linen" d="M496 314h72v14c0 12-8 18-18 18h-36c-10 0-18-6-18-18z"/><path class="linen dark" d="M532 314h36v14c0 12-8 18-18 18h-18z"/>
  <path class="line" d="M556 314v-42c0-10-16-10-16 0"/><path class="drops" d="M536 280v6M542 280v10M538 292v8"/>

  <!-- living room -->
  <path class="room living" d="M126 362h218v130H126z"/>
  <path class="beam" d="M144 378h40l70 114h-66z"/>
  <path class="glass" d="M144 378h40v52h-40z"/><path class="frame" d="M144 378h40v52h-40zM164 378v52"/>
  <path class="screen" d="M236 382h82v48h-82z"/><path class="shine" d="M242 388h30l-20 36h-10z"/>
  <path class="rug" d="M160 484h150l14 8H146z"/>
  <path class="sofa" d="M168 446c0-8 6-12 12-12h72c6 0 12 4 12 12v32h-96z"/><path class="sofa dark" d="M160 456c8-2 14 4 14 10v6h84v-6c0-6 6-12 14-10v28H160z"/>
  <path class="pillow" d="M184 444h18v18h-18z"/>
  <path class="plant" d="M322 462c-14-8-14-22-8-28 4 8 8 12 10 18 0-10 4-20 10-24 6 12 4 26-6 34z"/><path class="pot" d="M314 462h20l-3 24h-14z"/>

  <!-- kitchen -->
  <path class="room kitchen" d="M356 362h218v130H356z"/>
  <path class="cupboard" d="M372 376h92v34h-92z"/><path class="frame" d="M418 376v34M408 392v6M428 392v6"/>
  <path class="metal" d="M368 436h142v8H368z"/><path class="cupboard" d="M372 444h52v48h-52zM474 444h34v48h-34z"/><path class="frame" d="M398 444v48"/>
  <path class="oven" d="M424 440h50v52h-50z"/><path class="fire" d="M431 456h36v26h-36z"/><path class="metal" d="M431 449h36v3h-36z"/>
  <path class="line" d="M392 436v-14c0-8 12-8 12 0"/>
  <path class="fridge" d="M520 396h42v96h-42z"/><path class="fridge dark" d="M548 396h14v96h-14z"/><path class="frame" d="M520 426h42M526 406v12M526 434v18"/>

  <path class="floor" d="M112 348h476v14H112zM344 220h12v128h-12zM344 362h12v130h-12z"/>
  <path class="base" d="M104 492h492v16H104z"/>

  <g class="van"><path d="M10 446c0-6 4-10 10-10h72l22 28 12 4c4 2 6 4 6 8v24H10z"/><path class="glass" d="M74 444h16l16 20H74z"/><path class="stripe" d="M10 474h64v8H10z"/><circle class="tire" cx="38" cy="500" r="13"/><circle class="tire" cx="104" cy="500" r="13"/><circle class="hub" cx="38" cy="500" r="5"/><circle class="hub" cx="104" cy="500" r="5"/></g>
</svg>`;
