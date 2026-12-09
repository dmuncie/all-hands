// Between-mission scenes: hails on the main screen, then (sometimes) a crew vote and the Captain's call.
// A scene: { id, lines: [{ who, text }], vote?: { id, q, opts: [{ id, label }], fallback }, after?: { [optId]: lines } }

// What happened to Captain Kesh in Mission 1: taken prisoner (surrendered), pulled from an escape pod
// (her cruiser destroyed), or gone (her cruiser was still out there when we jumped).
export function keshFate(game) {
  const c = game.enemies.find((e) => e.type === 'destroyer');
  if (game.stats.surrendered || game.stats.prisonerAboard) return 'prisoner';
  if (!c || c.dead) return 'pod';
  return 'escaped';
}

export function debriefFor(game) {
  if (game.mode !== 'mission1' || !game.over || game.over.result !== 'won') return null;
  const fate = keshFate(game), n = game.stats.survivors || 12;
  const rell = [
    { who: 'rell', text: `You came for us, Captain. ${n} of us made it off that station because of you.` },
    { who: 'rell', text: "One more thing. They didn't want the relay. They wanted whoever answered the distress call." },
  ];
  if (fate === 'escaped') {
    return { id: 'm1-debrief', fate, lines: [...rell,
      { who: 'vasko', text: 'Good work bringing those people home. But the Ironwake cruiser got away, and its captain with it.' },
      { who: 'vasko', text: 'Next time, Captain, finish the job. Stand by for orders.' }] };
  }
  const caught = fate === 'prisoner'
    ? 'And you brought me something I have wanted for a year: an Ironwake captain, alive.'
    : 'And your crew pulled Captain Kesh out of an escape pod. An Ironwake captain, alive.';
  return {
    id: 'm1-debrief', fate,
    lines: [...rell,
      { who: 'vasko', text: `Good work out there. ${caught}` },
      { who: 'vasko', text: 'She will stand trial at Bastion Station, in public. The fringe worlds need to see what rebellion costs. Bring her in.' },
      { who: 'kesh', text: fate === 'prisoner' ? 'A show trial. You know what happens to my crew once the cameras are off.' : 'You already took my ship. Now he wants the rest of us on display.' },
      { who: 'kesh', text: 'I surrendered to you, Captain, not to him. Give me a shuttle and a head start, and I will pull my crew out of this war.' }],
    vote: { id: 'kesh', q: 'What do we do with Captain Kesh?', fallback: 'handover',
      opts: [{ id: 'handover', label: 'Hand her over at Bastion Station' }, { id: 'release', label: 'Give her a shuttle and let her go' }] },
    after: {
      handover: [
        { who: 'vasko', text: 'The right call, Captain. Bring her to Bastion. Your orders will follow.' },
        { who: 'kesh', text: 'Remember this day when they come for your world.' }],
      release: [
        { who: 'kesh', text: "A shuttle and a head start. I won't forget this, Captain. Neither will the Ironwake." },
        { who: 'vasko', text: 'Her shuttle broke loose on the way to Bastion? An Ironwake captain, gone, on your watch. I want a full report, Captain. Commander Ven will be reading it.' }],
    },
  };
}
