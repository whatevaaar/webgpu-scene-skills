# Fullscreen generative scenes (SCENE KIND) — pixel / quality / vertical

> **Por qué existe este archivo (sesión de producción VJ, 26+20 escenas).** El resto de la skill
> asume un **mundo 3D volable** (terreno + instancing + flocking + colisión + calib + post pesado).
> Para piezas **abstractas/ambientales/VJ** (un fragment shader a pantalla completa) ese andamiaje es
> sobredimensionado y frágil. Una arquitectura más simple resultó **mucho más robusta**: en una tanda,
> ~24 subagentes construyeron escenas y **todas pasaron el smoke a la 1ª–3ª iteración, 0 fallos**, y la
> MISMA plantilla escaló de "pixel art chunky" a "cinematográfico 720p" sólo cambiando parámetros.
> Trátalo como un **SCENE KIND** alternativo, no como el default.

## SCENE KIND — decide primero
- **`3d-world`** (default histórico): mundo volable WASD. Usa todo el contrato: `?pose` orbital, `?calib`,
  colisión+clamp de suelo, flocking en compute, flags `?noVeg/?noFlock/…`. Ver el resto de la skill.
- **`generative-fullscreen`**: UN fragment shader a pantalla completa (raymarch SDF o 2D), render a
  **baja resolución interna** + **upscale** y **post fijo**. Cámara scriptada (no WASD libre). **Desactiva**
  lo que no aplica: nada de `?calib`/colisión/flock/POSES-orbitales de 6 ejes. Mantén SÓLO los hooks de
  captura (`canvas#c`, `?flythrough=1`, `window.__ready`, `window.__perf`, ring buffer de perf).

Dentro de `generative-fullscreen`, dos ejes ortogonales:
- **RENDER MODE:** `pixel` (resolución interna baja + upscale **nearest** → pixeles grandes) · `quality`
  (resolución interna alta ~720p + upscale **linear** + sombras suaves/AO → cinematográfico).
- **ORIENTATION:** `landscape` (16:9) · `vertical` (9:16). **La orientación es ideología, no recorte**
  (ver abajo).

## Patrón arquitectónico (los dos pases)
> **Hallazgo repetido por múltiples builders:** separar radicalmente *qué se dibuja* de *cómo se revela*
> es lo que "carga" la calidad. La escena sólo devuelve HDR lineal razonable; el present pass fijo
> (ACES + filmic + viñeta + grano/dither) lo vuelve cinematográfico sin que la escena pelee el tonemap.

1. **Scene pass** → render a una textura `rgba16float` de **baja resolución interna**. El fragment
   implementa **sólo** `fn scene(uv:vec2f)->vec3f` (uv en [0,1]); devuelve color **lineal**.
2. **Present pass** → sampler **nearest** (pixel) o **linear** (quality) hacia el canvas, aplicando
   ACES + filmic + viñeta + dither. Este pase es **fijo y reutilizable** entre escenas.

Contrato mínimo del uniform (16 floats = 4×vec4): `res=(lowW,lowH,timeSeconds,aspect)`,
`cam=(a,b,dist,fov)`, y 2 vec4 libres para parámetros de escena/preset. El loop sólo actualiza este
buffer → **cero asignaciones por frame** se cumple trivialmente.

## Resolución interna y "pixeles grandes"
- **Landscape pixel:** fija el **ALTO interno** `H_INT` (~240–360) y deriva el ancho del aspecto.
- **Vertical pixel:** INVIERTE el eje — fija el **ANCHO interno** `W_INT` (~169–203) y deriva el alto
  del aspecto 9:16. (La plantilla landscape, que fija `H_INT`, produce pixeles diminutos en portrait.)
- Upscale ~5–6× = pixeles chunky bien visibles. Para `quality`, sube la resolución interna y usa sampler
  linear (sin pixelado).

## VERTICAL NATIVO (no horizontal recortado) — regla dura
Si ORIENTATION=vertical, **diseña geometría Y cámara para el cuadro ALTO**:
- **Resolución interna portrait** (fija `W_INT`, deriva alto).
- **Composición apilada en Y:** torres/columnas/hélices de figuras a lo largo del eje Y que llenan el
  alto; no una escena ancha centrada y luego croppeada.
- **Cámara con dolly en Y:** el flythrough sube/baja `camY` recorriendo la columna, con el *aim*
  desplazado — no un orbit plano alrededor de un origen fijo.
- **POSES de 4 componentes** `(yaw, pitch, dist, camY)` — las POSES orbitales de 3 componentes del
  `3d-world` no encuadran una composición vertical.
- **Smoke/critic en PORTRAIT:** captura con viewport **540×960** (o 1080×1920) y afirma `h>w`. El smoke
  landscape 1280×720 del `3d-world` **miente** sobre la composición vertical.

## Helpers estándar (inclúyelos en la plantilla — máximo salto de calidad por línea)
Sombras suaves + AO fueron, con diferencia, el mayor salto de calidad por línea de código — más que
cualquier truco de material. Para cualquier raymarch SDF, incluye de fábrica:
```wgsl
fn softshadow(ro:vec3f, rd:vec3f)->f32{
  var res=1.0; var t=0.05;
  for(var i=0;i<24;i=i+1){ let h=map(ro+rd*t); if(h<0.002){ return 0.0; }
    res=min(res, 10.0*h/t); t+=clamp(h,0.03,0.4); if(t>12.0){ break; } }
  return clamp(res,0.0,1.0);
}
fn ao(p:vec3f, n:vec3f)->f32{
  var o=0.0; var s=1.0;
  for(var i=0;i<5;i=i+1){ let d=0.04+0.12*f32(i); o+=(d-map(p+n*d))*s; s*=0.6; }
  return clamp(1.0-1.6*o,0.0,1.0);
}
```
Para escenas con firma 2D (moiré, voronoi, CRT) la "firma" vive en `scene()`; aún así pasa por el
present fijo.

## Material-id: que `map()` devuelva `vec2<f32>(dist, matId)` (NO un global mutable)
> **Footgun confirmado ~8 veces de forma independiente.** Un patrón tentador es escribir el material-id
> en un `var<private>` global dentro de `map()`. Pero `nrm()`, `softshadow()` y `ao()` **re-llaman
> `map()` DESPUÉS del hit** y pisan el global antes de usarlo → material parpadeante/equivocado.

- **Preferido:** `fn map(p:vec3f)->vec2<f32>` devolviendo `vec2(dist, id)`; el raymarch usa `.x`, el
  shading lee `.y` del hit. Elimina la clase de bug entera.
- **Si usas global:** captura el id en un **local INMEDIATAMENTE tras el hit**, antes de cualquier
  `nrm/softshadow/ao`. Documenta el porqué en el código.

## WGSL — palabras reservadas que muerden como identificadores
WGSL reserva identificadores que rompen el build aunque no se usen como keyword. Evítalos como nombres
de variable/función: **`target`** (descubierto en producción — NO está en las listas típicas),
`patch`, `sample`, `filter`, `shared`, `enum`, `handle`, `common`, `mat`, `vec`, `texture`. Usa
`aim`/`tgt` en vez de `target`, `samp` en vez de `sample`, etc. Otros gotchas recurrentes: literales
f32 (`1.0`, no `1`), `for(var i=0;i<N;i=i+1)`, nada de int↔float implícito, `textureSample` sólo en
control de flujo uniforme (no tras un `return`/branch no-uniforme), `%` es *truncated-rem* (para
GLSL-mod usa `a-b*floor(a/b)`).

## Audio / reactividad — OPCIONAL y desacoplado
Muchas piezas VJ "reaccionan al kick/bajo", pero **la reactividad debe ser opcional y externa por
defecto**. Expón un uniform `aud=(kick,bass,mid,level)` y dos backends:
- **off / time-driven (default):** movimiento suave y continuo por tiempo (rotación, órbita lenta,
  crecimiento cíclico). SIN envolventes de kick, SIN pulsos sincopados (`exp(-fract(beat))`), SIN
  flashes al golpe. Esto hace que la grabación sea **determinista** (reproducible para el flythrough) y
  deja la escena como **base** limpia para engancharle audio por fuera (TouchDesigner, etc.).
- **real (opt-in):** Web Audio (mic/línea) escribiendo `aud` por frame.
> Si el usuario pide "sólo las bases, la reactividad la pongo yo afuera" → NO metas movimiento falso de
> kick; el pulso sincopado se ve como ruido cuando luego se superpone audio real.

## Entrega / export de video
- Graba el flythrough determinista con `scene-verify/reference/record-video.js` (orientación
  `horizontal`/`vertical`, duración parametrizable). Para `vertical` sale 1080×1920 nativo.
- Convierte a **mp4** para herramientas de video (TouchDesigner, etc.):
  `ffmpeg -y -i in.webm -c:v libx264 -crf 22 -preset medium -pix_fmt yuv420p -movflags +faststart out.mp4`.
  **Escenas de alta entropía** (moiré, voronoi denso, campos glow) explotan de tamaño a crf bajo → sube
  a crf 25–28. `ffmpeg-static` (npm, sin admin) sirve si no hay ffmpeg en PATH.

## Series: varía el ARQUETIPO ESTRUCTURAL, no la paleta (análogo generativo del anti-"mismo toolkit")
> **Por qué (fallo real de producción).** Una serie de 20 videos verticales se construyó como 2 familias
> (hélice de octaedros + campo de cubos orbitando) × 10 paletas. Resultado: **las 20 se veían casi
> idénticas** — "la misma escena con otro color". Es el mismo fallo que la doctrina anti-"mismo toolkit"
> del `3d-world`, trasladado a lo generativo: variar sólo el color NO da variedad.

Cuando produzcas una **serie** de piezas generativas, cada una debe diferir en su **arquetipo
estructural**, no en la paleta. Los ejes que SÍ dan variedad (elige distinto por pieza):
- **Topología de composición:** objetos discretos dispersos · una sola arquitectura continua envolvente
  que se atraviesa · estructura recursiva/fractal · retícula/lattice que se reconfigura · un único hero
  colosal · capas/shells concéntricas · campo ondulatorio.
- **Recorrido de cámara:** dolly/caída en Y · push-in al punto de fuga · grúa alrededor de un hero ·
  orbital · estática con sujeto que rota · espiral.
- **Disposición espacial:** scatter · lattice regular · anidado/recursivo · apilado · radial.
- **Firma de sombreado:** facetas planas · bandas cuantizadas · aristas/wireframe · contacto AO duro ·
  siluetas a contraluz.
La paleta es el ÚLTIMO eje, no el primero. Regla práctica: si dos piezas de la serie comparten
topología+recorrido+disposición, son la misma pieza — cambia una de esas, no el color.

## Nota para arquetipos de "cámara que cae/mira por un eje" (túnel/pozo/shaft)
Si la cámara avanza a lo largo de un eje (descenso por un pozo, vuelo por un túnel), **mantén el eje
central DESPEJADO**: cualquier geometría que cruce el eje (p.ej. un lattice en cruz, una barra central)
tapa la lente al pasar su plano y arruina el frame. Pon el detalle en el **perímetro** (marcos, paredes,
studs en esquinas) y deja el centro como punto de fuga. Verifícalo con una pose de profundidad media
(`?pose=N`) además del frente.

## Gotchas de template/encuadre (mordieron a varios builders en producción)
- **NO pongas backticks (`` ` ``) dentro de comentarios WGSL.** El shader vive en un template literal JS
  (`` const src = `...` ``); un backtick en un comentario del WGSL **cierra el literal** y el smoke
  falla con un `SyntaxError` engañoso tipo "Unexpected identifier 'x'". Mordió ≥3 veces. Usa comillas
  simples o ninguna en los comentarios del shader.
- **El fullscreen-triangle del scaffold entrega `uv.y` creciendo hacia ABAJO en pantalla.** En escenas
  con eje Y vertical y composición ASIMÉTRICA (crecimiento que sube, suelo abajo, frente arriba), esto
  invierte el encuadre **silenciosamente aunque el smoke "pase"** (quedó el suelo arriba / el frente de
  crecimiento abajo). Fix: niega el ray vertical (`pp.y = -pp.y`) tras construir `pp`. Verifica la
  orientación mirando el smoke, no sólo que cargue.
- **Raymarch con campos NO conservativos** (unión `min` de cajas, cubos rotados por celda, culling de
  celdas, lattices) **salta el objeto** y deja el frame negro pese a pasar el smoke. **Clampa el paso**
  (`t += clamp(d*0.7, 0.02, 0.4)`) siempre que el `map()` no sea una SDF métrica real.
- **Kaleido-IFS / fold con scale-pull alto puede VACIAR el campo visible** (empuja todo fuera del rango
  de marcha → negro). Baja iteraciones/scale y acerca la banda de pared al tubo central.
- **Heightfields no leen de frente.** Un relieve de olas/columnas visto perpendicular parece una
  retícula plana de azulejos; usa cámara **oblicua rasante** + teñido por altura para que el relieve lea.

## Gate visual, igual que siempre
El RENDER MODE no exime del critic: pide explícitamente "**júzgalo como obra y vuelve a iterar**". Sin
esa instrucción, los builders paran en "funciona" (compila y no es negro) en vez de "es bello". Confirma
composición (vertical si aplica), legibilidad de la figura, paleta, y que el movimiento NO parezca pulsar
a un beat si se pidió sin reactividad.
