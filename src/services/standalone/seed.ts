import { BIBLE_VERSIONS_CATALOG, CANONICAL_BIBLE_BOOKS } from '../../../shared/bibleCatalog';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  PRAYER_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  SANCTUARY_BACKDROP_PRESETS,
  SCRIPTURE_SANCTUARY_BACKDROP_URL,
} from '../../../shared/mediaSanitizers';
import { ALL_ACTIONS, ALL_MODULES, buildRoleSeedSpecs } from '../../../shared/permissions';
import { nowIso, uuid, type StandaloneDbState } from './types';

export function buildInitialDb(): StandaloneDbState {
  const ts = nowIso();
  const permissions: StandaloneDbState['permissions'] = [];
  const permMap = new Map<string, string>();
  for (const mod of ALL_MODULES) {
    for (const act of ALL_ACTIONS) {
      const id = uuid();
      permMap.set(`${mod}:${act}`, id);
      permissions.push({ id, module: mod, action: act, description: `${act} en ${mod}`, created_at: ts, updated_at: ts });
    }
  }

  const rolesSpec = buildRoleSeedSpecs();
  const roles: StandaloneDbState['roles'] = [];
  const rolePermissions: StandaloneDbState['rolePermissions'] = [];
  for (const r of rolesSpec) {
    const rid = uuid();
    roles.push({
      id: rid,
      slug: r.slug,
      name: r.name,
      description: r.description,
      is_system: 1,
      created_at: ts,
      updated_at: ts,
    });
    for (const g of r.grants) {
      const pid = permMap.get(g);
      if (pid) rolePermissions.push({ id: uuid(), role_id: rid, permission_id: pid, deleted_at: null });
    }
  }

  const minWorshipId = uuid();
  const minMediaId = uuid();
  const minYouthId = uuid();
  const minPastoralId = uuid();
  const ministries: StandaloneDbState['ministries'] = [
    { id: minWorshipId, name: 'Alabanza y Adoración', description: 'Músicos, voces y dirección musical de Casa de Campeones.', color_hex: '#F59E0B', created_at: ts, updated_at: ts },
    { id: minMediaId, name: 'Producción Audiovisual', description: 'Proyección, transmisión OBS, iluminación, cámaras y sonido.', color_hex: '#06B6D4', created_at: ts, updated_at: ts },
    { id: minYouthId, name: 'Jóvenes Casa de Campeones', description: 'Reuniones juveniles, discipulado y eventos especiales.', color_hex: '#10B981', created_at: ts, updated_at: ts },
    { id: minPastoralId, name: 'Ministerio Pastoral', description: 'Predicación, consejería y dirección espiritual de la iglesia.', color_hex: '#8B5CF6', created_at: ts, updated_at: ts },
  ];

  const bgWorship = DEFAULT_SANCTUARY_BACKDROP_URL;
  const bgCyan = PRESENTATION_SANCTUARY_BACKDROP_URL;
  const bgScripture = SCRIPTURE_SANCTUARY_BACKDROP_URL;
  const bgWelcome = DEFAULT_SANCTUARY_BACKDROP_URL;
  const bgPrayer = PRAYER_SANCTUARY_BACKDROP_URL;

  const mediaAssets: StandaloneDbState['mediaAssets'] = [
    ...SANCTUARY_BACKDROP_PRESETS.map((bg) => ({
      id: bg.id,
      title: bg.title,
      media_type: 'image' as const,
      source_type: 'local' as const,
      url: bg.url,
      mime_type: 'image/jpeg',
      file_size: 0,
      duration_sec: 0,
      category: bg.category,
      tags: bg.tags,
      drive_file_id: '',
      youtube_id: '',
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    })),
    {
      id: uuid(),
      title: 'Video Bumper — Bienvenidos a Casa de Campeones',
      media_type: 'youtube',
      source_type: 'youtube',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
      mime_type: 'video/youtube',
      file_size: 0,
      duration_sec: 180,
      category: 'bienvenida',
      tags: 'youtube,bumper,intro',
      drive_file_id: '',
      youtube_id: 'jfKfPfyJRdk',
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    },
  ];

  const rawPlaylists = [
    {
      name: 'Música Ambiental — Pre-Servicio',
      category: 'ambiental',
      description: 'Pads cálidos y atmósferas instrumentales para recepción de la congregación.',
      items: [
        { id: uuid(), title: 'Atmósfera del Santuario (Pad Cálido)', artist: 'CDC Instrumental', category: 'ambiental', url: '', durationSec: 360, synthPreset: 'warm-pad' },
        { id: uuid(), title: 'Brisa de Mañana (Piano Suave)', artist: 'CDC Instrumental', category: 'ambiental', url: '', durationSec: 285, synthPreset: 'soft-piano' },
      ],
    },
    {
      name: 'Música de Bienvenida',
      category: 'bienvenida',
      description: 'Fondos alegres y acogedores para el saludo inicial y anuncios.',
      items: [
        { id: uuid(), title: 'Casa de Campeones — Apertura', artist: 'CDC Worship Band', category: 'bienvenida', url: '', durationSec: 240, synthPreset: 'strings-amber' },
      ],
    },
    {
      name: 'Música de Transición',
      category: 'transicion',
      description: 'Cortinas musicales para cambios de bloque, ofrendas y testimonios.',
      items: [
        { id: uuid(), title: 'Puente Instrumental — Transición', artist: 'CDC Media Studio', category: 'transicion', url: '', durationSec: 180, synthPreset: 'soft-piano' },
      ],
    },
  ];
  const audioPlaylists = rawPlaylists.map((p) => ({
    id: uuid(),
    name: p.name,
    category: p.category,
    description: p.description,
    items: p.items,
    items_json: JSON.stringify(p.items),
    created_at: ts,
    updated_at: ts,
  }));

  const songsSeed = [
    {
      title: 'Tu Fidelidad',
      author: 'Marcos Witt',
      key: 'D',
      bpm: 68,
      category: 'Adoración',
      bg: bgWorship,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'D          Bm7        Em7\nTu fidelidad es grande\nA7                  D\nTu fidelidad incomparable es', lyrics: 'Tu fidelidad es grande\nTu fidelidad incomparable es' },
        { type: 'coro', label: 'Coro', chords: 'Bm7                Em7\nNadie como Tú, bendito Dios\nA7                  D\nGrande es Tu fidelidad', lyrics: 'Nadie como Tú, bendito Dios\nGrande es Tu fidelidad' },
        { type: 'puente', label: 'Final / Repetición', chords: 'G       A/G       F#m7   Bm7\nGrande es Tu fidelidad\nEm7     A7        D\nPor siempre Te alabaré', lyrics: 'Grande es Tu fidelidad\nPor siempre Te alabaré' },
      ],
    },
    {
      title: 'Aquí Estás (Way Maker)',
      author: 'Sinach / Versión Español',
      key: 'E',
      bpm: 68,
      category: 'Adoración',
      bg: bgCyan,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'A               E\nAquí estás, Te vemos mover\nB                 C#m\nTe adoraré, Te adoraré', lyrics: 'Aquí estás, Te vemos mover\nTe adoraré, Te adoraré\nAquí estás, obrando en mí\nTe adoraré, Te adoraré' },
        { type: 'coro', label: 'Coro', chords: 'A                    E\nMilagroso, abres camino\nB                    C#m\nCumples promesas, luz en tinieblas', lyrics: 'Milagroso, abres camino\nCumples promesas, luz en tinieblas\nMi Dios, así eres Tú' },
        { type: 'puente', label: 'Puente', chords: 'A                 E\nAunque no pueda ver, estás obrando\nB                 C#m\nAunque no pueda ver, estás obrando', lyrics: 'Aunque no pueda ver, estás obrando\nAunque no pueda ver, estás obrando\nSiempre estás, siempre estás obrando' },
      ],
    },
    {
      title: 'Cuán Grande Es Él',
      author: 'Himno Clásico / En Espíritu y en Verdad',
      key: 'G',
      bpm: 72,
      category: 'Himno',
      bg: bgWorship,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'G                    C\nSeñor mi Dios, al contemplar los cielos\nG        D           G\nEl firmamento y las estrellas mil', lyrics: 'Señor mi Dios, al contemplar los cielos\nEl firmamento y las estrellas mil\nAl oír Tu voz en los potentes truenos\nY ver brillar el sol en su cenit' },
        { type: 'coro', label: 'Coro', chords: 'G          C        G\nMi corazón entona la canción\nD                  G\nCuán grande es Él, cuán grande es Él', lyrics: 'Mi corazón entona la canción\nCuán grande es Él, cuán grande es Él\nMi corazón entona la canción\nCuán grande es Él, cuán grande es Él' },
      ],
    },
    {
      title: 'Digno Es El Señor',
      author: 'Danilo Montero',
      key: 'G',
      bpm: 74,
      category: 'Adoración',
      bg: bgPrayer,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'G         C/G        G\nGracias por la cruz, oh Dios\nG         D/F#       Em7\nEl precio que pagaste por mí', lyrics: 'Gracias por la cruz, oh Dios\nEl precio que pagaste por mí\nLlevando mi pecado allí\nSublime amor, Tu gracia me salvó' },
        { type: 'coro', label: 'Coro', chords: 'G          D/F#      Em7\nDigno es el Señor\nC          G/B       D\nEn Su trono está', lyrics: 'Digno es el Señor\nEn Su trono está\nHoy Te coronamos Rey\nY reinas con poder' },
      ],
    },
  ];

  const songs: StandaloneDbState['songs'] = songsSeed.map((s) => {
    const sid = uuid();
    return {
      id: sid,
      title: s.title,
      author: s.author,
      musical_key: s.key,
      bpm: s.bpm,
      category: s.category,
      background_url: s.bg,
      version: 1,
      created_at: ts,
      updated_at: ts,
      sections: s.sections.map((sec, idx) => ({
        id: uuid(),
        song_id: sid,
        section_type: sec.type,
        label: sec.label,
        lyrics: sec.lyrics,
        chords: sec.chords,
        sort_order: idx,
      })),
    };
  });

  const bibleVersions = BIBLE_VERSIONS_CATALOG.map((v) => ({
    id: uuid(),
    code: v.code,
    name: v.name,
    language: v.language,
  }));
  const bibleBooks: StandaloneDbState['bibleBooks'] = [];
  const bookLookupByVersion = new Map<string, Map<string, string>>();
  for (const ver of bibleVersions) {
    const m = new Map<string, string>();
    for (const b of CANONICAL_BIBLE_BOOKS) {
      const bid = uuid();
      m.set(b.name, bid);
      bibleBooks.push({
        id: bid,
        version_id: ver.id,
        name: b.name,
        short_name: b.short,
        testament: b.testament,
        book_order: b.order,
        chapters_count: b.chapters,
      });
    }
    bookLookupByVersion.set(ver.code, m);
  }

  const versesSeed: Array<{ book: string; ch: number; v: number; RVR1960: string; NVI: string; DHH: string; NTV: string }> = [
    { book: 'Génesis', ch: 1, v: 1, RVR1960: 'En el principio creó Dios los cielos y la tierra.', NVI: 'Dios, en el principio, creó los cielos y la tierra.', DHH: 'En el comienzo de todo, Dios creó el cielo y la tierra.', NTV: 'En el principio, Dios creó los cielos y la tierra.' },
    { book: 'Salmos', ch: 23, v: 1, RVR1960: 'Jehová es mi pastor; nada me faltará.', NVI: 'El Señor es mi pastor, nada me falta;', DHH: 'El Señor es mi pastor; nada me falta.', NTV: 'El Señor es mi pastor; tengo todo lo que necesito.' },
    { book: 'Salmos', ch: 23, v: 2, RVR1960: 'En lugares de delicados pastos me hará descansar; junto a aguas de reposo me pastoreará.', NVI: 'en verdes pastos me hace descansar. Junto a tranquilas aguas me conduce;', DHH: 'En verdes praderas me hace descansar, a las aguas tranquilas me conduce,', NTV: 'En verdes prados me deja descansar; me conduce junto a arroyos tranquilos.' },
    { book: 'Salmos', ch: 91, v: 1, RVR1960: 'El que habita al abrigo del Altísimo morará bajo la sombra del Omnipotente.', NVI: 'El que habita al abrigo del Altísimo se acoge a la sombra del Todopoderoso.', DHH: 'El que vive bajo la sombra protectora del Altísimo y Todopoderoso,', NTV: 'Los que viven al amparo del Altísimo encontrarán descanso a la sombra del Todopoderoso.' },
    { book: 'Proverbios', ch: 3, v: 5, RVR1960: 'Fíate de Jehová de todo tu corazón, y no te apoyes en tu propia prudencia.', NVI: 'Confía en el Señor de todo corazón, y no en tu propia inteligencia.', DHH: 'Confía de todo corazón en el Señor y no en tu propia inteligencia.', NTV: 'Confía en el Señor con todo tu corazón; no dependas de tu propio entendimiento.' },
    { book: 'Isaías', ch: 41, v: 10, RVR1960: 'No temas, porque yo estoy contigo; no desmayes, porque yo soy tu Dios que te esfuerzo; siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia.', NVI: 'Así que no temas, porque yo estoy contigo; no te angusties, porque yo soy tu Dios. Te fortaleceré y te ayudaré; te sostendré con mi diestra victoriosa.', DHH: 'No tengas miedo, pues yo estoy contigo; no temas, pues yo soy tu Dios. Yo te doy fuerzas, yo te ayudo, yo te sostengo con mi mano victoriosa.', NTV: 'No tengas miedo, porque yo estoy contigo; no te desalientes, porque yo soy tu Dios. Te daré fuerzas y te ayudaré; te sostendré con mi mano derecha victoriosa.' },
    { book: 'Juan', ch: 3, v: 16, RVR1960: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.', NVI: '»Porque tanto amó Dios al mundo que dio a su Hijo unigénito, para que todo el que cree en él no se pierda, sino que tenga vida eterna.', DHH: 'Pues Dios amó tanto al mundo, que dio a su Hijo único, para que todo aquel que cree en él no muera, sino que tenga vida eterna.', NTV: '»Pues Dios amó tanto al mundo que dio a su único Hijo, para que todo el que crea en él no se pierda, sino que tenga vida eterna.' },
    { book: 'Juan', ch: 14, v: 6, RVR1960: 'Jesús le dijo: Yo soy el camino, y la verdad, y la vida; nadie viene al Padre, sino por mí.', NVI: '—Yo soy el camino, la verdad y la vida —le contestó Jesús—. Nadie llega al Padre sino por mí.', DHH: 'Jesús le contestó: —Yo soy el camino, la verdad y la vida. Solamente por mí se puede llegar al Padre.', NTV: 'Jesús le contestó: —Yo soy el camino, la verdad y la vida; nadie puede ir al Padre si no es por medio de mí.' },
    { book: 'Romanos', ch: 8, v: 28, RVR1960: 'Y sabemos que a los que aman a Dios, todas las cosas les ayudan a bien, esto es, a los que conforme a su propósito son llamados.', NVI: 'Ahora bien, sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, los que han sido llamados de acuerdo con su propósito.', DHH: 'Sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, a los cuales él ha llamado de acuerdo con su propósito.', NTV: 'Y sabemos que Dios hace que todas las cosas cooperen para el bien de quienes lo aman y son llamados según el propósito que él tiene para ellos.' },
    { book: 'Romanos', ch: 8, v: 37, RVR1960: 'Antes, en todas estas cosas somos más que vencedores por medio de aquel que nos amó.', NVI: 'Sin embargo, en todo esto somos más que vencedores por medio de aquel que nos amó.', DHH: 'Pero en todo esto salimos más que vencedores por medio de aquel que nos amó.', NTV: 'Claro que no, a pesar de todas estas cosas, nuestra victoria es absoluta por medio de Cristo, quien nos amó.' },
    { book: 'Filipenses', ch: 4, v: 13, RVR1960: 'Todo lo puedo en Cristo que me fortalece.', NVI: 'Todo lo puedo en Cristo que me fortalece.', DHH: 'A todo puedo hacerle frente, pues Cristo es quien me sostiene.', NTV: 'Pues todo lo puedo hacer por medio de Cristo, quien me da las fuerzas.' },
    { book: 'Hebreos', ch: 11, v: 1, RVR1960: 'Es, pues, la fe la certeza de lo que se espera, la convicción de lo que no se ve.', NVI: 'Ahora bien, la fe es la garantía de lo que se espera, la certeza de lo que no se ve.', DHH: 'Tener fe es tener la plena seguridad de recibir lo que se espera; es estar convencidos de la realidad de cosas que no vemos.', NTV: 'La fe demuestra la realidad de lo que esperamos; es la evidencia de las cosas que no podemos ver.' },
  ];
  const bibleVerses: StandaloneDbState['bibleVerses'] = [];
  for (const row of versesSeed) {
    for (const ver of bibleVersions) {
      const bookId = bookLookupByVersion.get(ver.code)?.get(row.book);
      const versionMap: Record<string, string> = {
        RVR1960: row.RVR1960,
        NVI: row.NVI,
        DHH: row.DHH,
        NTV: row.NTV,
      };
      const text = versionMap[ver.code] || row.RVR1960;
      if (bookId && text) {
        bibleVerses.push({ id: uuid(), version_id: ver.id, book_id: bookId, chapter: row.ch, verse: row.v, text, version: 1, created_at: ts, updated_at: ts });
      }
    }
  }

  const presId = uuid();
  const presentations: StandaloneDbState['presentations'] = [
    {
      id: presId,
      title: 'Bienvenida & Anuncios — Casa de Campeones',
      description: 'Diapositivas institucionales de bienvenida, visión y próximos eventos.',
      aspect_ratio: '16:9',
      ministry_id: minMediaId,
      version: 1,
      created_at: ts,
      updated_at: ts,
      slides: [
        { id: uuid(), presentation_id: presId, title: 'Bienvenidos a Casa de Campeones', body: 'Nos alegra recibirte hoy en la casa de Dios.\nPrepara tu corazón para adorar.', notes: 'Proyectar 10 minutos antes del inicio.', background_url: bgWelcome, layout_type: 'center', render_mode: 'text', slide_image_url: '', canvas_json: '', sort_order: 0 },
        { id: uuid(), presentation_id: presId, title: 'Serie Dominical: Más Que Vencedores', body: 'Romanos 8:37 · En todo esto somos más que vencedores por medio de aquel que nos amó.', notes: 'Paso al bloque de predicación.', background_url: bgScripture, layout_type: 'center', render_mode: 'text', slide_image_url: '', canvas_json: '', sort_order: 1 },
        { id: uuid(), presentation_id: presId, title: 'Grupos de Conexión Semanales', body: 'Miércoles 7:30 PM · Inscríbete en el punto de información al finalizar el culto.', notes: 'Mostrar durante anuncios finales.', background_url: bgCyan, layout_type: 'center', render_mode: 'text', slide_image_url: '', canvas_json: '', sort_order: 2 },
      ],
    },
  ];

  const evId = uuid();
  const events: StandaloneDbState['events'] = [
    {
      id: evId,
      name: 'Culto Dominical — Casa de Campeones',
      event_date: new Date().toISOString().slice(0, 10),
      event_time: '10:00',
      ministry_id: minWorshipId,
      responsible_user_id: null,
      status: 'approved',
      notes: 'Servicio general con proyección, OBS y Pantalla de Tarima.',
      version: 1,
      created_at: ts,
      updated_at: ts,
      items: [
        { id: uuid(), event_id: evId, item_type: 'presentation', reference_id: presId, title: 'Bienvenida & Anuncios — Casa de Campeones', subtitle: 'Presentación · 3 diapositivas', payload_json: '{}', sort_order: 0, duration_sec: 300 },
        { id: uuid(), event_id: evId, item_type: 'song', reference_id: songs[0].id, title: 'Tu Fidelidad', subtitle: 'Adoración · Tonalidad D · 68 BPM', payload_json: '{}', sort_order: 1, duration_sec: 300 },
        { id: uuid(), event_id: evId, item_type: 'song', reference_id: songs[1].id, title: 'Aquí Estás (Way Maker)', subtitle: 'Adoración · Tonalidad E · 68 BPM', payload_json: '{}', sort_order: 2, duration_sec: 360 },
        { id: uuid(), event_id: evId, item_type: 'bible', reference_id: '', title: 'Romanos 8:37 (RVR1960)', subtitle: 'Lectura Bíblica Central', payload_json: JSON.stringify({ versionCode: 'RVR1960', bookName: 'Romanos', chapter: 8, verse: 37 }), sort_order: 3, duration_sec: 180 },
        { id: uuid(), event_id: evId, item_type: 'song', reference_id: songs[3].id, title: 'Digno Es El Señor', subtitle: 'Ministración · Tonalidad G · 74 BPM', payload_json: '{}', sort_order: 4, duration_sec: 300 },
      ],
      members: [],
    },
  ];

  const obsTemplates: StandaloneDbState['obsTemplates'] = [
    {
      id: uuid(),
      name: 'Subtítulo Inferior Cinematográfico',
      is_default: 1,
      created_at: ts,
      updated_at: ts,
      style_json: JSON.stringify({
        position: 'lower-third',
        fontFamily: 'Outfit',
        fontSize: 34,
        textColor: '#F8FAFC',
        accentColor: '#06B6D4',
        bgOpacity: 0.72,
        bgColor: '#0B0F17',
        textShadow: true,
        animation: 'slide-up',
        showReference: true,
      }),
    },
    {
      id: uuid(),
      name: 'Centro Broadcast Limpio',
      is_default: 0,
      created_at: ts,
      updated_at: ts,
      style_json: JSON.stringify({
        position: 'center',
        fontFamily: 'Outfit',
        fontSize: 44,
        textColor: '#FFFFFF',
        accentColor: '#F59E0B',
        bgOpacity: 0.45,
        bgColor: '#0B0F17',
        textShadow: true,
        animation: 'fade',
        showReference: true,
      }),
    },
  ];

  const stageLayouts: StandaloneDbState['stageLayouts'] = [
    { id: uuid(), profile_key: 'pastor', name: 'Perfil Pastor', config_json: JSON.stringify({ showClock: true, showTimers: true, showNextItem: true, showChords: false, largeScripture: true }) },
    { id: uuid(), profile_key: 'musicos', name: 'Perfil Músicos', config_json: JSON.stringify({ showClock: true, showTimers: true, showNextStanza: true, showChords: true, largeScripture: false }) },
    { id: uuid(), profile_key: 'produccion', name: 'Perfil Producción', config_json: JSON.stringify({ showClock: true, showTimers: true, showNextItem: true, showMessages: true, showChords: false }) },
  ];

  const audioOutputs: StandaloneDbState['audioOutputs'] = [
    { id: uuid(), device_id: 'default', label: 'Salida Principal del Sistema (WebAudio)', platform: 'Navegador / WebAudio', is_default: 1, assigned_deck: 'primary' },
    { id: uuid(), device_id: 'aux-bus', label: 'Consola Auxiliar — Música Secundaria (Canal B)', platform: 'Audio Bus', is_default: 0, assigned_deck: 'secondary' },
  ];

  const settings: StandaloneDbState['settings'] = {
    church_name: { value: 'Casa de Campeones', is_secret: false, description: 'Nombre oficial de la congregación', updated_at: ts },
    ui_theme: { value: 'original', is_secret: false, description: 'Apariencia global de la interfaz', updated_at: ts },
    require_screen_token: { value: 'false', is_secret: false, description: 'Exigir clave de acceso para /obs/lyrics y /stage', updated_at: ts },
    screen_access_token: { value: uuid().replace(/-/g, '').slice(0, 16), is_secret: true, description: 'Clave protegida para pantallas OBS y Tarima', updated_at: ts },
    cloud_sync_url: { value: '', is_secret: false, description: 'Endpoint remoto opcional', updated_at: ts },
    custom_backgrounds_v2: { value: 'seeded', is_secret: false, description: 'Fondos personalizados CDC incluidos', updated_at: ts },
    cleanup_legacy_backdrops_v2: { value: 'done', is_secret: false, description: 'Fondos anteriores actualizados', updated_at: ts },
  };

  return {
    roles,
    permissions,
    rolePermissions,
    users: [],
    userRoles: [],
    ministries,
    ministryMembers: [],
    songs,
    bibleVersions,
    bibleBooks,
    bibleVerses,
    bibleFetchedChapters: [],
    presentations,
    mediaAssets,
    events,
    obsTemplates,
    stageLayouts,
    audioPlaylists,
    audioOutputs,
    driveConnections: [],
    syncQueue: [],
    auditLogs: [],
    settings,
  };
}
