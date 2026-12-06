import type {
  SlideCanvasData,
  SlideImageElement,
  SlideShapeElement,
  SlideShapeKind,
  SlideTextElement,
} from '../../../shared/types';
import { parseSlideCanvasJson } from '../../../shared/types';

export interface SlideTemplatePreset {
  id: string;
  name: string;
  category: string;
  previewColor: string;
  build: () => SlideCanvasData;
}

export const SANCTUARY_BACKDROPS = [
  {
    id: 'cielo-lago-nocturno',
    label: 'Cielo Nocturno y Lago',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
  },
  {
    id: 'via-lactea-montanas',
    label: 'Vía Láctea en las Montañas',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
  },
  {
    id: 'oceano-amanecer',
    label: 'Océano al Amanecer',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
  },
  {
    id: 'destellos-dorados-bokeh',
    label: 'Destellos Dorados Bokeh',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
  },
  {
    id: 'sanctuary-cyan',
    label: 'Santuario Profundo',
    url: '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg',
  },
  {
    id: 'welcome-stage',
    label: 'Escenario Bienvenida',
    url: '/src/assets/images/church_welcome_stage_1795892934113.jpg',
  },
  {
    id: 'worship-rays',
    label: 'Adoración Dorada',
    url: '/src/assets/images/worship_golden_rays_1795892933164.jpg',
  },
  {
    id: 'scripture-stone',
    label: 'Escritura Piedra',
    url: '/src/assets/images/scripture_dark_stone_1795892933441.jpg',
  },
  {
    id: 'prayer-bokeh',
    label: 'Oración Cálida',
    url: '/src/assets/images/prayer_ambient_bokeh_1795892934435.jpg',
  },
];

export function makeElementId(prefix = 'el'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createTextElement(
  overrides: Partial<SlideTextElement> = {},
  zIndex = 1
): SlideTextElement {
  return {
    id: makeElementId('txt'),
    name: overrides.name || 'Cuadro de texto',
    type: 'text',
    x: 240,
    y: 420,
    width: 1440,
    height: 240,
    rotation: 0,
    opacity: 1,
    zIndex,
    visible: true,
    locked: false,
    text: 'Escribe aquí tu texto',
    fontFamily: 'Outfit',
    fontSize: 72,
    fontWeight: 'bold',
    fontStyle: 'normal',
    textAlign: 'center',
    verticalAlign: 'middle',
    color: '#FFFFFF',
    backgroundColor: '',
    borderRadius: 16,
    padding: 24,
    lineHeight: 1.2,
    letterSpacing: 0,
    textShadow: true,
    ...overrides,
  };
}

export function createShapeElement(
  shape: SlideShapeKind,
  overrides: Partial<SlideShapeElement> = {},
  zIndex = 1
): SlideShapeElement {
  const isLine = shape === 'line';
  const isCircle = shape === 'circle';
  const isPill = shape === 'pill-badge';
  return {
    id: makeElementId('shp'),
    name:
      overrides.name ||
      (shape === 'rect'
        ? 'Rectángulo'
        : shape === 'round-rect'
        ? 'Tarjeta redondeada'
        : shape === 'circle'
        ? 'Círculo'
        : shape === 'line'
        ? 'Línea divisoria'
        : 'Insignia'),
    type: 'shape',
    shape,
    x: isLine ? 460 : isCircle ? 760 : 560,
    y: isLine ? 536 : isCircle ? 340 : 340,
    width: isLine ? 1000 : isCircle ? 400 : isPill ? 440 : 800,
    height: isLine ? 8 : isCircle ? 400 : isPill ? 96 : 360,
    rotation: 0,
    opacity: 1,
    zIndex,
    visible: true,
    locked: false,
    fillColor: isLine ? '#06B6D4' : isPill ? '#06B6D4' : 'rgba(15, 23, 42, 0.72)',
    borderColor: isLine ? '' : 'rgba(255, 255, 255, 0.18)',
    borderWidth: isLine ? 0 : 2,
    borderRadius: isPill ? 999 : shape === 'round-rect' ? 28 : 0,
    ...overrides,
  };
}

export function createImageElement(
  src: string,
  overrides: Partial<SlideImageElement> = {},
  zIndex = 1
): SlideImageElement {
  return {
    id: makeElementId('img'),
    name: overrides.name || 'Imagen',
    type: 'image',
    src,
    x: 560,
    y: 220,
    width: 800,
    height: 600,
    rotation: 0,
    opacity: 1,
    zIndex,
    visible: true,
    locked: false,
    fit: 'contain',
    borderRadius: 16,
    borderColor: '',
    borderWidth: 0,
    ...overrides,
  };
}

export function legacySlideToCanvas(slide: any): SlideCanvasData {
  const existing = parseSlideCanvasJson(slide?.canvas_json);
  if (existing) {
    return existing;
  }
  if (slide?.render_mode === 'image_slide' && slide?.slide_image_url) {
    return {
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'image',
        imageUrl: slide.slide_image_url,
        overlayDarkness: 0,
      },
      elements: [],
    };
  }
  const hasBg = Boolean(slide?.background_url);
  return {
    version: 1,
    width: 1920,
    height: 1080,
    background: hasBg
      ? {
          type: 'image',
          imageUrl: slide.background_url,
          overlayDarkness: 52,
        }
      : {
          type: 'gradient',
          gradientFrom: '#081635',
          gradientTo: '#0D264F',
          gradientAngle: 135,
          overlayDarkness: 0,
        },
    elements: [
      ...(slide?.title
        ? [
            createTextElement(
              {
                name: 'Título',
                x: 200,
                y: 260,
                width: 1520,
                height: 130,
                fontFamily: 'Outfit',
                fontSize: 54,
                fontWeight: 'bold',
                color: '#67E8F9',
                text: String(slide.title),
                padding: 12,
              },
              1
            ),
          ]
        : []),
      createTextElement(
        {
          name: 'Contenido principal',
          x: 180,
          y: slide?.title ? 410 : 320,
          width: 1560,
          height: 380,
          fontFamily: 'Plus Jakarta Sans',
          fontSize: 72,
          fontWeight: 'bold',
          color: '#FFFFFF',
          text: String(slide?.body || 'Contenido de la diapositiva'),
          padding: 16,
        },
        2
      ),
    ],
  };
}

export const SLIDE_TEMPLATES_16_9: SlideTemplatePreset[] = [
  {
    id: 'blank-dark',
    name: 'En blanco',
    category: 'Básica',
    previewColor: '#090D16',
    build: () => ({
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'gradient',
        gradientFrom: '#081122',
        gradientTo: '#111C33',
        gradientAngle: 140,
        overlayDarkness: 0,
      },
      elements: [
        createTextElement(
          {
            name: 'Título principal',
            x: 220,
            y: 410,
            width: 1480,
            height: 220,
            fontFamily: 'Outfit',
            fontSize: 88,
            fontWeight: 'bold',
            color: '#FFFFFF',
            text: 'Haz doble clic para editar',
          },
          1
        ),
      ],
    }),
  },
  {
    id: 'sermon-cover',
    name: 'Portada de Mensaje',
    category: 'Predicación',
    previewColor: '#0B2447',
    build: () => ({
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'image',
        imageUrl: '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg',
        overlayDarkness: 58,
      },
      elements: [
        createShapeElement(
          'line',
          {
            name: 'Línea superior',
            x: 820,
            y: 295,
            width: 280,
            height: 8,
            fillColor: '#06B6D4',
          },
          1
        ),
        createTextElement(
          {
            name: 'Etiqueta de serie',
            x: 320,
            y: 330,
            width: 1280,
            height: 80,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 34,
            fontWeight: 'semibold',
            color: '#67E8F9',
            letterSpacing: 3,
            text: 'CASA DE CAMPEONES · MENSAJE DOMINICAL',
          },
          2
        ),
        createTextElement(
          {
            name: 'Título del sermón',
            x: 160,
            y: 425,
            width: 1600,
            height: 220,
            fontFamily: 'Outfit',
            fontSize: 108,
            fontWeight: 'extrabold',
            color: '#FFFFFF',
            text: 'Fe que Mueve Montañas',
          },
          3
        ),
        createTextElement(
          {
            name: 'Subtítulo / Predicador',
            x: 320,
            y: 665,
            width: 1280,
            height: 90,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 40,
            fontWeight: 'normal',
            color: '#E2E8F0',
            text: 'Serie de enseñanza · Mateo 17:20',
          },
          4
        ),
      ],
    }),
  },
  {
    id: 'scripture-card',
    name: 'Cita Bíblica Ilustrada',
    category: 'Escritura',
    previewColor: '#1E1B2E',
    build: () => ({
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'image',
        imageUrl: '/src/assets/images/scripture_dark_stone_1795892933441.jpg',
        overlayDarkness: 60,
      },
      elements: [
        createShapeElement(
          'round-rect',
          {
            name: 'Marco del versículo',
            x: 180,
            y: 190,
            width: 1560,
            height: 700,
            fillColor: 'rgba(11, 15, 23, 0.72)',
            borderColor: 'rgba(245, 158, 11, 0.45)',
            borderWidth: 2,
            borderRadius: 28,
          },
          1
        ),
        createTextElement(
          {
            name: 'Texto bíblico',
            x: 260,
            y: 260,
            width: 1400,
            height: 440,
            fontFamily: 'Playfair Display',
            fontSize: 64,
            fontWeight: 'semibold',
            fontStyle: 'italic',
            color: '#FFFFFF',
            lineHeight: 1.32,
            text: '“Todo lo puedo en Cristo que me fortalece.”',
          },
          2
        ),
        createTextElement(
          {
            name: 'Referencia bíblica',
            x: 360,
            y: 720,
            width: 1200,
            height: 90,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 42,
            fontWeight: 'bold',
            color: '#FCD34D',
            text: 'Filipenses 4:13 · RVR1960',
          },
          3
        ),
      ],
    }),
  },
  {
    id: 'two-columns',
    name: 'Puntos del Mensaje (2 Col.)',
    category: 'Enseñanza',
    previewColor: '#0F172A',
    build: () => ({
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'gradient',
        gradientFrom: '#070B12',
        gradientTo: '#13203A',
        gradientAngle: 160,
        overlayDarkness: 0,
      },
      elements: [
        createTextElement(
          {
            name: 'Encabezado',
            x: 120,
            y: 90,
            width: 1680,
            height: 110,
            fontFamily: 'Outfit',
            fontSize: 68,
            fontWeight: 'bold',
            textAlign: 'left',
            color: '#FFFFFF',
            text: 'Puntos Clave de Hoy',
          },
          1
        ),
        createShapeElement(
          'round-rect',
          {
            name: 'Tarjeta Izquierda',
            x: 120,
            y: 250,
            width: 810,
            height: 690,
            fillColor: 'rgba(15, 23, 42, 0.85)',
            borderColor: 'rgba(56, 189, 248, 0.35)',
            borderWidth: 2,
            borderRadius: 24,
          },
          2
        ),
        createShapeElement(
          'round-rect',
          {
            name: 'Tarjeta Derecha',
            x: 990,
            y: 250,
            width: 810,
            height: 690,
            fillColor: 'rgba(15, 23, 42, 0.85)',
            borderColor: 'rgba(56, 189, 248, 0.35)',
            borderWidth: 2,
            borderRadius: 24,
          },
          3
        ),
        createTextElement(
          {
            name: 'Punto 1',
            x: 170,
            y: 310,
            width: 710,
            height: 560,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 44,
            fontWeight: 'semibold',
            textAlign: 'left',
            verticalAlign: 'top',
            color: '#F1F5F9',
            lineHeight: 1.4,
            text: '01 · Permanecer firmes\n\nEdifica tu casa sobre la Palabra y mantén el enfoque cada día de la semana.',
          },
          4
        ),
        createTextElement(
          {
            name: 'Punto 2',
            x: 1040,
            y: 310,
            width: 710,
            height: 560,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 44,
            fontWeight: 'semibold',
            textAlign: 'left',
            verticalAlign: 'top',
            color: '#F1F5F9',
            lineHeight: 1.4,
            text: '02 · Servir en unidad\n\nCamina junto a tu familia espiritual y comparte esperanza con tu comunidad.',
          },
          5
        ),
      ],
    }),
  },
  {
    id: 'announcement-split',
    name: 'Anuncio Semanal con Foto',
    category: 'Anuncios',
    previewColor: '#162447',
    build: () => ({
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'gradient',
        gradientFrom: '#081635',
        gradientTo: '#0E2954',
        gradientAngle: 120,
        overlayDarkness: 0,
      },
      elements: [
        createImageElement(
          '/src/assets/images/church_welcome_stage_1795892934113.jpg',
          {
            name: 'Fotografía lateral',
            x: 90,
            y: 120,
            width: 780,
            height: 840,
            fit: 'cover',
            borderRadius: 28,
            borderColor: 'rgba(255,255,255,0.18)',
            borderWidth: 2,
          },
          1
        ),
        createShapeElement(
          'pill-badge',
          {
            name: 'Etiqueta',
            x: 960,
            y: 210,
            width: 360,
            height: 76,
            fillColor: '#06B6D4',
            borderWidth: 0,
            borderRadius: 999,
          },
          2
        ),
        createTextElement(
          {
            name: 'Texto insignia',
            x: 960,
            y: 210,
            width: 360,
            height: 76,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 30,
            fontWeight: 'extrabold',
            color: '#070B12',
            textShadow: false,
            padding: 8,
            text: 'PRÓXIMO EVENTO',
          },
          3
        ),
        createTextElement(
          {
            name: 'Título del anuncio',
            x: 960,
            y: 330,
            width: 840,
            height: 220,
            fontFamily: 'Outfit',
            fontSize: 82,
            fontWeight: 'extrabold',
            textAlign: 'left',
            color: '#FFFFFF',
            text: 'Noche de Oración y Adoración',
          },
          4
        ),
        createTextElement(
          {
            name: 'Detalles y horario',
            x: 960,
            y: 590,
            width: 840,
            height: 260,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 42,
            fontWeight: 'normal',
            textAlign: 'left',
            verticalAlign: 'top',
            color: '#CBD5E1',
            lineHeight: 1.45,
            text: 'Viernes · 7:30 PM\nTemplo Principal · Casa de Campeones\nEntrada libre para toda la familia.',
          },
          5
        ),
      ],
    }),
  },
  {
    id: 'welcome-lower',
    name: 'Bienvenida Franja Inferior',
    category: 'Bienvenida',
    previewColor: '#271D12',
    build: () => ({
      version: 1,
      width: 1920,
      height: 1080,
      background: {
        type: 'image',
        imageUrl: '/src/assets/images/worship_golden_rays_1795892933164.jpg',
        overlayDarkness: 30,
      },
      elements: [
        createShapeElement(
          'rect',
          {
            name: 'Franja inferior',
            x: 0,
            y: 740,
            width: 1920,
            height: 340,
            fillColor: 'rgba(7, 11, 18, 0.86)',
            borderColor: 'rgba(251, 191, 36, 0.4)',
            borderWidth: 2,
          },
          1
        ),
        createTextElement(
          {
            name: 'Mensaje de bienvenida',
            x: 120,
            y: 785,
            width: 1680,
            height: 140,
            fontFamily: 'Outfit',
            fontSize: 78,
            fontWeight: 'bold',
            textAlign: 'left',
            color: '#FFFFFF',
            text: '¡Bienvenidos a Casa de Campeones!',
          },
          2
        ),
        createTextElement(
          {
            name: 'Subtítulo inferior',
            x: 120,
            y: 925,
            width: 1680,
            height: 85,
            fontFamily: 'Plus Jakarta Sans',
            fontSize: 38,
            fontWeight: 'normal',
            textAlign: 'left',
            color: '#FDE68A',
            text: 'Nos alegra adorar a Dios junto a ti hoy',
          },
          3
        ),
      ],
    }),
  },
];
