// Draws the coupon card. The triangle pattern is made from the card number, so every card looks different.
function drawCard(canvas, v, shop) {
  const W = 1012, H = 638, S = 2; // bank card shape, 600 dpi
  canvas.width = W * S;
  canvas.height = H * S;
  const g = canvas.getContext('2d');
  g.scale(S, S);
  const head = (w, px) => `${w} ${px}px Bahnschrift, 'Segoe UI', 'Nirmala UI', sans-serif`;
  const fit = (text, weight, px, max) => {
    g.font = head(weight, px);
    while (px > 16 && g.measureText(text).width > max) g.font = head(weight, --px);
  };

  g.fillStyle = '#0b4634';
  g.fillRect(0, 0, W, H);

  let seed = [...v.number].reduce((a, c) => (a * 31 + Number(c) + 7) >>> 0, 17);
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const side = 92, rowH = side * 0.866;
  for (let r = 0; r * rowH < H; r++) {
    for (let c = 0; c < 26; c++) {
      const x = W - c * (side / 2), y = r * rowH, up = (r + c) % 2 === 0;
      const strength = 1 - c / 15 + (rnd() - 0.5) * 0.5; // thick on the right, fades to the left
      const pick = rnd();
      if (strength <= 0.12) continue;
      g.globalAlpha = Math.min(1, strength);
      g.fillStyle = pick > 0.93 ? '#f5b82e' : ['#0f5a43', '#14694f', '#1b7a5d', '#0d5039'][Math.floor(pick * 4.3) % 4];
      g.beginPath();
      if (up) { g.moveTo(x, y); g.lineTo(x + side / 2, y + rowH); g.lineTo(x - side / 2, y + rowH); }
      else { g.moveTo(x - side / 2, y); g.lineTo(x + side / 2, y); g.lineTo(x, y + rowH); }
      g.fill();
    }
  }
  g.globalAlpha = 1;
  // A dark band keeps the number readable over the pattern.
  g.fillStyle = 'rgba(6, 42, 31, .82)';
  g.fillRect(0, 292, W, H - 292);

  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillStyle = '#ffffff';
  fit(shop.companyName, 700, 50, 560);
  g.fillText(shop.companyName, 56, 98);
  g.fillStyle = '#cfe5db';
  g.font = head(400, 27);
  g.fillText('Regular customer coupon card', 56, 140);

  const offer = Calc.offer(v);
  fit(offer, 700, 66, 330);
  const ow = g.measureText(offer).width;
  g.fillStyle = '#f5b82e';
  g.fillRect(W - 56 - ow - 44, 48, ow + 44, 96);
  g.fillStyle = '#0b2e23';
  g.textBaseline = 'middle';
  g.fillText(offer, W - 56 - ow - 22, 99);
  g.textBaseline = 'alphabetic';

  g.fillStyle = '#ffffff';
  fit(Calc.groupCard(v.number), 600, 78, W - 112);
  g.fillText(Calc.groupCard(v.number), 56, 392);

  g.font = head(400, 22);
  g.fillStyle = '#a9cdbf';
  g.fillText('NAME', 56, 462);
  g.fillText('VALID UNTIL', 700, 462);
  g.fillStyle = '#ffffff';
  fit(v.holder_name, 600, 42, 600);
  g.fillText(v.holder_name, 56, 508);
  g.font = head(600, 42);
  g.fillText(Calc.showDate(v.valid_to), 700, 508);

  const contact = [shop.companyPhone, shop.companyAddress].filter(Boolean).join('  |  ');
  g.fillStyle = '#cfe5db';
  fit(contact, 400, 24, W - 112);
  g.fillText(contact, 56, 584);
}
