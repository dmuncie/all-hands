// Characters who hail the ship. Portraits are in portraits/<key>_{neutral,talk,blink}.webp
// (made in Gemini; see the Pilot Arc Cast doc).
export const CAST = {
  vasko: { name: 'Fleet Admiral Imre Vasko', title: 'Accord Fleet Command', side: 'accord' },
  ven: { name: 'Commander Saela Ven', title: 'Accord Political Office', side: 'accord' },
  rell: { name: 'Chief Tomas Rell', title: 'Kessa Relay', side: 'accord' },
  kesh: { name: 'Captain Mara Kesh', title: 'Ironwake Cruiser', side: 'ironwake' },
  varrek: { name: 'Broker Varrek', title: 'Ironwake Intelligence', side: 'ironwake' },
  arun: { name: 'Elder Nessa Arun', title: 'Teyl Refugee Convoy', side: 'fringe' },
};
export const portrait = (key, frame = 'neutral') => `portraits/${key}_${frame}.webp`;
