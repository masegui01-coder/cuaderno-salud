// Things that cannot wait for a valoración. On the family's page Claude reads later, so what sounds like an
// emergency is answered here and at once, by fixed rules. A rule can only add a warning; it never says all is well.
// When in doubt it warns: the warning can be closed, a missed emergency cannot be undone.

// How people really write on a phone, in a hurry: the usual slips are read as the word they stand for.
const SLIPS = [
  [/\bdesmall/g, 'desmay'], [/\b(se|me|le|te|nos) a (\w+(?:ado|ido|to|cho))\b/g, '$1 ha $2'], [/^a (\w+(?:ado|ido))\b/g, 'ha $1'], [/\bh?aog/g, 'ahog'], [/\bhaog/g, 'ahog'], [/\benfart/g, 'infart'], [/\binfalto/g, 'infarto'], [/\bh?ictu\b/g, 'ictus'], [/\bhictus\b/g, 'ictus'],
  [/\bco[mn][bv]ul[sc]i/g, 'convulsi'], [/\bbomit/g, 'vomit'], [/\bemorragi/g, 'hemorragi'], [/\binconcient/g, 'inconscient'], [/\bcabesa\b/g, 'cabeza'], [/\bcora[sz]on\b/g, 'corazon'],
  [/\bconosimiento\b/g, 'conocimiento'], [/\bsui[sz]id/g, 'suicid'], [/\brespirasion\b/g, 'respiracion'], [/\brrespir/g, 'respir'], [/\bpexo\b/g, 'pecho'], [/\bsangrr/g, 'sangr'],
  [/\balerjia/g, 'alergia'], [/\bparali[sz]ad/g, 'paralizad'], [/\bopre[sc]ion\b/g, 'opresion'], [/\bpre[sc]ion\b/g, 'presion'], [/\bhaora\b/g, 'ahora'], [/\bq\b/g, 'que'], [/\bxq\b/g, 'porque'],
];
const plain = (s) => SLIPS.reduce((t, [re, to]) => t.replace(re, to), String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' '));

const CALL_112 = { tel: '112', icon: 'emergency', title: 'Esto puede ser urgente: llama al 112', text: 'Si está pasando ahora, llama ya o ve a urgencias. No esperes a que Claude lo lea.' };
const CALL_024 = { tel: '024', icon: 'emergency', title: 'No estás a solas: llama al 024', text: 'Es gratis, confidencial y atiende las 24 horas. Si hay peligro ahora mismo, llama al 112.' };

const REL = '(?:madre|padre|mama|papa|abuel[oa]s?|herman[oa]s?|ti[oa]s?|prim[oa]s?|suegr[oa]s?|famili\\w*|amig[oa]s?|vecin[oa]s?)';
const HALF = '(?:un lado|medio lado|media|el lado|la mitad)';

// Swallowing something: only what has already happened («me he tomado», «se tomó», «ha bebido»). «Me tomo todas las
// pastillas» is how someone says they follow their treatment.
const TOOK = '(?:(?:(?:me|se|le|nos) )?(?:he|ha|han|hemos) (?:tomado|tragado|bebido|comido|ingerido)|me (?:tome|trague|bebi|comi)|se (?:tomo|trago|bebio|comio)|acab[ao] de (?:tomar|tragar|beber)(?:me|se)?)';
const MANY = '(?:[89]|\\d{2,}|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|veinti\\w+|treinta|cuarenta|cincuenta|muchas|muchos|muchisim[oa]s|demasiad[oa]s|un monton de|un punado de|tod[oa]s (?:las |los |mis |sus )?|varias cajas de)';
const PILLS = '(?:pastillas?|medicamentos?|medicinas?|comprimidos?|capsulas?|grageas?|tabletas?)';
const BOX = '(?:(?:una|la|toda la|media|otra|dos|tres) cajas?|(?:un|el|todo el|medio|otro) (?:bote|blister|frasco|envase|paquete|tubo)|(?:caja|bote|blister|frasco) enter[oa])';
const POISON = '(?:lejia|amoniaco|detergente|lavavajillas|suavizante|salfuman|aguarras|disolvente|anticongelante|matarratas|raticida|insecticida|veneno|sosa|desatascador|gasolina|una pila|pilas|un iman|imanes|pegamento|friegasuelos|limpiacristales)';
const LIMB = '(?:brazo|pierna|mano|pie)';
const JUMP = '(?:la |el |un |una |las |los )?(?:ventana|balcon|puente|azotea|terraza|vias|tren|metro|barranco|acantilado|un coche|los coches)';
const CUTS = '(?:los brazos|las munecas|las venas|las piernas|los muslos|la piel|a proposito|aposta|con cuchillas?|con una cuchilla)';
const DAZED = '(?:vomit\\w+|no recuerd\\w+|no (?:se|me) acuerd\\w+|confus[oa]|desorientad[oa]|aturdid[oa]|somnolient[oa]|adormilad[oa]|no (?:se )?despierta|no reacciona|(?:ve|veo) doble|sangra\\w* por (?:el oido|la nariz|un oido)|se ha quedado dormid[oa]|habla rar[oa]|dice cosas raras|pupilas?)';
const LANGS = '(?:ingles|frances|aleman|italiano|portugues|chino|arabe|ruso|rumano|euskera|catalan|gallego|valenciano|espanol|castellano|idiomas?|en publico|delante de|por telefono|con (?:el|la|mi|su|ell[oa]s?|nadie|gente)|de (?:esto|eso|ello|mi|el tema))';
const TONGUES = 'bien(?! ' + LANGS + ')|claro|casi|apenas|nada|normal|con normalidad|y|ni|desde|de repente|de golpe|ahora|hoy|ni moverme';

// «El pecho» is also the breast: nursing and the period are told apart from the heart by what is said around it
// (and what weighs on it may be a rucksack).
const BREAST = /\b(?:mochila|bolso|portabebes|dar de mamar|lactar|lactando|mamar|(?:dar|doy|da|dando)(?:le)? (?:la )?teta|subida de la leche|sacaleches|ingurgitaci\w+|d(?:ar|oy|a|ando)(?:le)? (?:el )?pecho|lactancia|amamant\w+|mastitis|pezon(?:es)?|(?:la|con la|de la|mi) regla|menstruaci\w+|(?:el|mi|con el) periodo|premenstrual|sujetador|(?:bulto|nodulo|quiste) en (?:el|un|mi) pecho)\b/;

/** A and B in the same sentence, whichever comes first, at most `gap` characters apart. */
function both(a, b, gap) {
  return new RegExp(`\\b${a}\\b[^.;]{0,${gap}}\\b${b}\\b|\\b${b}\\b[^.;]{0,${gap}}\\b${a}\\b`);
}
const SIDE = '(?:brazo|pierna|mano|pie|lado|cara|cuerpo)';
// A limb or a side that has gone to sleep, lost its strength or will not move.
const WEAK = `(?:se (?:me|le) (?:ha |han |esta |queda |quedo |ha quedado |han quedado )?(?:dormid[oa]s?|duerme|acorchad[oa]|paralizad[oa]|sin fuerza|floj[oa]|muert[oa]|caid[oa]|cae) (?:de repente |de golpe )?(?:el |la |un |una |todo el |toda la |medio |media )?${SIDE}|se (?:me|le) (?:ha |esta )?(?:quedado|queda) (?:el |la |un |una |todo el |toda la )${SIDE} (?:\\w+ )?(?:dormid[oa]|sin fuerza|floj[oa]|muert[oa]|paralizad[oa])|(?:dormid[oa]|paralizad[oa]|acorchad[oa]) (?:media cara|medio cuerpo|medio lado|un lado|la mitad)|no (?:siento|siente|noto|nota|muevo|mueve) (?:bien )?(?:el |la |un |una |medio |media )${SIDE}|no (?:puedo|puede) (?:mover|levantar|subir) (?:bien )?(?:el |la |un |una )${SIDE}|hormigueo en (?:todo )?(?:el |un |medio )(?:lado|cuerpo)|hormigueo en (?:el |la |un |una )${SIDE} (?:derech[oa]|izquierd[oa])|sin fuerza en (?:el |la |un |una )${SIDE})`;
const SPEECH = '(?:habl(?:o|a) (?:muy |un poco )?(?:mal|rar[oa])|(?:me|le) cuesta (?:mucho )?hablar|no (?:me|le) salen las palabras|se (?:me|le) traba la lengua|arrastr\\w+ las palabras|no se (?:me|le) entiende|balbuce\\w+|no (?:puedo|puede) (?:casi )?hablar)';
const SUDDEN = '(?:de repente|de golpe|de pronto|repentinamente|desde hace (?:un rato|unos minutos|media hora|una hora|\\d+ minutos))';
const ALLERGEN = '(?:(?:ha|han|he|acaba de) (?:picado|picar)|pico (?:una|un|algo)|picadura|(?:he|ha) comido|(?:despues de|tras) (?:comer|tomar|ponerme|ponerle|la inyeccion|la vacuna|el antibiotico)|(?:me|le) han puesto (?:una inyeccion|la vacuna|un contraste)|marisco|cacahuetes?|frutos secos)';
const CHILD = /\b(?:bebes?|nin[oa]s?|hij[oa]s?|niet[oa]s?|sobrin[oa]s?|recien nacid[oa]|pequen[oa]|criatura|lactante)\b/;
// An age of days or weeks, or of one or two months, said as an age («de tres semanas», «tiene dos meses»).
const NEWBORN = /\brecien nacid[oa]\b|\b(?:de|tiene|con|cumple|cumplio|que tiene) (?:solo |apenas |casi )?(?:(?:\d{1,2}|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte) (?:dias?|semanas?)|(?:un|1|dos|2) mes(?:es)?|mes y medio)\b(?! (?:de (?!vida|edad)|con|seguid|ya|mal|asi))/;
const FEVER = '\\bfiebre\\b|\\bfebril\\b|\\b(?:3[89]|4[01])(?:[.,]\\d)?\\b(?! ?(?:anos|semanas|dias|kilos|kg|meses|minutos|horas))';
const HAS_FEVER = /(?<!\bsin )(?<!\bni )(?<!\bno tengo )(?<!\bno tiene )(?<!\bnada de )\bfiebre\b|\b(?:3[89]|4[01])(?:[.,]\d)? (?:de temperatura|grados)\b/;

// [warning, what is written, what must not be around it, what else the sentence must hold]
const RULES = [
  [CALL_024, /\bsuicid\w*/, /\b(?:murio|fallecio|se suicido|por suicidio|suicidio de)\b/],
  // Wanting to die, said any way round: «quiero matarme», «me quiero matar», «se quiere morir», «me voy a matar».
  [CALL_024, /\b(?:quitar(?:me|se) la vida|matarme|(?:me|se) (?:quier[oe]|quisiera|querria|gustaria|voy a|va a|dan ganas de|apetece) (?:matar|morir|suicidar)(?:me|se)?|(?:quier[oe]|quisiera|voy a|va a|pienso en|ha pensado en|he pensado en) (?:matar|morir|suicidar)(?:me|se)|no quier[oe] (?:seguir viviendo|seguir aqui|vivir(?! (?:en|con|alli|aqui en|cerca|lejos|sol[oa]|de alquiler|junt[oa]s?|del?|para)\b))|(?:quier[oe]|quisiera|me gustaria) dejar de (?:vivir|existir)|ganas de (?:morir(?:me)?|matarme|no despertar)|(?:no (?:tengo|tiene|me quedan|le quedan)|sin|he perdido las|ha perdido las|se (?:me|le) (?:han )?quita\w* las) ganas de (?:vivir|seguir(?: viviendo| adelante| aqui)?)|(?:quiero|ganas de|pienso en|pensado en) (?:desaparecer|quitarme de en medio|acabar con (?:todo(?! (?:el|la|los|las|lo|esto de|este|esta|mi trabajo|el trabajo)\b)|mi vida))|acabar con mi vida|hacer(?:me|se) dano|me (?:hago|he hecho) cortes|me (?:corto|he cortado|corte|estoy cortando) (?:los brazos|las munecas|las venas|las piernas|los muslos|a proposito|aposta|adrede)|cortar(?:me|se) (?:las venas|los brazos|las munecas)|autolesi\w*|mejor muert[oa]|(?:gustaria|quisiera|preferiria|desearia|querria|ojala) (?:estar|estuviera|estuviese) muert[oa]|ojala (?:me muriera|me muriese|no despertar\w*)|no (?:le |me )?(?:veo|ve|encuentro|encuentra) (?:ningun |el )?sentido a (?:la vida|mi vida|vivir|seguir)|(?:la|mi|esta) vida no tiene (?:ningun )?sentido|no (?:merece|vale) la pena (?:seguir )?(?:vivir|viviendo|seguir)|para que (?:seguir viviendo|vivir)|no (?:aguanto|puedo|soporto) mas (?:con )?(?:esta |mi )vida|(?:tirar|arrojar|lanzar)(?:me|se) (?:por|de|desde|a|al) (?:la ventana|el balcon|un balcon|un puente|el puente|las vias|tren|el tren|la azotea)|ahorcar(?:me|se)|mejor sin mi)\b/,
    /\bmorir(?:me|se)? de (?:la |el )?(?:risa|verguenza|calor|hambre|sueno|ganas|frio|sed|miedo|envidia|pena|amor|asco)\b|\bmatar(?:me|se|nos)? a (?:\w+(?:ar|er|ir)|base)\b/],
  [CALL_112, new RegExp(`\\b${TOOK}\\b[^.;]{0,30}?\\b(?:${MANY} ?${PILLS}|${BOX}|${POISON}|(?:mas|demasiadas|muchas) (?:${PILLS} |dosis )?de la cuenta|(?:el doble|el triple) de (?:la dosis|${PILLS}))\\b|\\b${TOOK}\\b[^.;]{0,40}\\b${PILLS}\\b[^.;]{0,15}\\b(?:de golpe|juntas|a la vez|de una vez|seguidas)\\b|\\bsobredosis\\b|\\bse ha intoxicado\\b|\\bintoxicacion (?:con|por) (?:${PILLS}|${POISON})`), /\bque (?:me|se) tome\b|\b(?:al|este|cada|por) (?:mes|semana|ano)\b|\ba la semana\b|\b(?:gominolas|caramelos|chicles|galletas|bombones|pipas)\b/],
  // Said sideways: jumping, not waking up, wanting it all to end, cutting oneself on purpose.
  [CALL_024, new RegExp(`\\b(?:(?:me|se) (?:quier[oe]|quisiera|querria|gustaria|voy a|va a|dan ganas de|apetece) tirar(?:me|se)?|(?:quier[oe]|quisiera|voy a|va a|pienso en|ha pensado en|he pensado en|ganas de) tirar(?:me|se)) (?:por|de|desde|a|al|debajo de) ${JUMP}|\\b(?:me gustaria|ojala|quisiera|querria|quiero|prefer\\w+|desearia|ganas de) (?:dormirme y )?no despertar(?:me)?\\b|\\b(?:quier[oe]|quisiera|ojala|deseo|solo quiero) que (?:se |todo )?(?:acabe|termine|acabase|acabara|terminase|terminara)(?: ya)? (?:todo|de una vez|esto ya|ya todo|esta vida|este sufrimiento)|\\bque se acabe todo\\b|\\bse (?:corta|ha cortado|esta cortando|hace cortes|ha hecho cortes|autolesiona)(?: en)? ${CUTS}|\\bse hace cortes\\b|\\bautolesi\\w+`), /\b(?:con un cristal|con un cuchillo cocinando|afeitando\w*|depilando\w*|sin querer|trabajando|cocinando|accidente)\b/],
  // Blood that does not stop, or that comes up from inside.
  [CALL_112, /\bdesangr\w+|\bno (?:para|deja|paraba|dejaba) de (?:salir(?:me|le)?|echar|brotar|manar|perder) (?:mucha )?sangre\b|\b(?:sale|salia|echa|pierd[eo]|perdiendo|perdido|brota) (?:mucha|muchisima|tanta) sangre\b|\b(?:un )?chorro de sangre\b|\b(?:ech\w+|expuls\w+|sal\w+|escup\w+|arroj\w+|devuel\w+) (?:mucha |algo de |un poco de )?sangre (?:por la boca|al toser|con la tos|tosiendo)\b|\bsangre (?:por la boca|al toser|en el vomito)\b/],
  // A throat that closes, or nothing going down.
  [CALL_112, /\b(?:tengo|tiene|noto|nota|siento|siente) la garganta (?:cerrada|cerrandose|que se (?:me|le) cierra)\b|\bno (?:puedo|puede|consigo|consigue|soy capaz de|es capaz de) (?:ni )?tragar (?:ni )?(?:(?:mi|la|su) )?(?:saliva|agua|liquidos|nada)\b|\bno (?:puedo|puede) ni tragar\b/],
  // Too much medicine, said the way people say it.
  [CALL_112, new RegExp(`\\b(?:me he|se ha|me|se) pasado con (?:las |los |la |el |mis |sus )?(?:${PILLS}|dosis|medicacion|insulina|sintrom|paracetamol|tranquilizantes|somniferos)\\b`)],
  // A blow to the head or a fall, and then something that is not right.
  [CALL_112, new RegExp(`\\b(?:golpe\\w*|porrazo|trompazo|caid[oa]|cai|cayo|caerse|caerme)\\b[^.;]{0,70}\\b${DAZED}|\\b${DAZED}[^.;]{0,50}\\b(?:golpe\\w* (?:en|contra) la cabeza|caida)\\b`)],
  // Suddenly not themselves.
  [CALL_112, /\b(?:confus[oa]s?|desorientad[oa]s?|aturdid[oa]s?|no (?:me|nos|la|lo) reconoce|no sabe quien (?:es|soy|somos)|dice cosas (?:raras|sin sentido)|delira\w*)\b[^.;]{0,30}\b(?:de repente|de golpe|de pronto|repentinamente|desde hace (?:un rato|una hora|unas horas)|desde esta (?:manana|tarde|noche)|ahora mismo)\b|\b(?:de repente|de golpe|de pronto)\b[^.;]{0,30}\b(?:confus[oa]s?|desorientad[oa]s?|no (?:me|nos|la|lo) reconoce|no sabe quien (?:es|soy))\b|\bno sabe (?:ni )?(?:donde esta|que dia es|en que ano)\b/,
    /\b(?:alzheimer|demencia|desde hace (?:meses|anos|tiempo|mucho)|lleva (?:meses|anos))\b/],
  // A small child with fever who is not reacting as usual.
  [CALL_112, /\b(?:bebes?|recien nacid[oa]|lactante|nin[oa]s?|hij[oa]s?|niet[oa]s?|pequen[oa]s?)\b[^.;]{0,50}\bfiebre\b[^.;]{0,50}\b(?:adormilad\w+|somnolient\w+|aletargad\w+|muy decaid\w+|no (?:se )?despierta|no reacciona|no responde|(?:muy )?floj[oa]|como un trapo|manchas|respira (?:mal|raro|muy rapido|con dificultad)|no quiere (?:comer|mamar|beber)|llora sin parar)\b|\bfiebre\b[^.;]{0,40}\b(?:bebes?|recien nacid[oa]|lactante)\b[^.;]{0,40}\b(?:adormilad\w+|somnolient\w+|no reacciona|no (?:se )?despierta)\b/],
  // Pregnant, and the baby is not felt.
  [CALL_112, /\bno (?:noto|siento|nota|siente|he notado|ha notado) (?:al bebe|a la bebe|al nino|a la nina|que (?:el bebe |la bebe |el nino |la nina )?se mueva|los movimientos|(?:sus )?pataditas|moverse al bebe)\b|\b(?:el|la|mi) bebe (?:no se mueve|ha dejado de moverse|se mueve (?:mucho )?menos)\b|\bno noto (?:al bebe )?moverse\b/],
  // About to pass out.
  [CALL_112, /\b(?:me voy|se va|creo que (?:me )?voy|siento que (?:me )?voy|estoy a punto|esta a punto|a punto) (?:a|de) desmayar(?:me|se)?\b|\b(?:siento|noto) que me desmayo\b/],
  [CALL_112, /\b(?:dolor\w*|presion|opresion|pinchazos?|punzadas?|quemazon|ardor|molestias?|peso|angustia|tirantez)\b[^.;]{0,30}\b(?:pecho|torax|esternon)\b|\bdolor(?:es)? toracic\w+/, BREAST],
  [CALL_112, /\b(?:duel\w+|dolia|dolido|apriet\w+|oprim\w+|pesa|quema|arde|ardiendo|pincha)\b[^.;]{0,25}\b(?:pecho|torax|esternon)\b|\b(?:pecho|torax)\b[^.;]{0,12}\b(?:duel\w+|apriet\w+|oprim\w+|pesa|quema|arde)\b/, BREAST],
  // «Mi abuela tuvo un infarto» is history; «creo que me está dando un infarto» is now; «tengo miedo a un infarto» is a worry.
  [CALL_112, /\b(?:creo que|parece|puede (?:ser|que|estar)|podria|sera|esta(?:r)? (?:dando|teniendo|sufriendo)|(?:me|le) (?:esta dando|ha dado|da)|acab[ao] de|tengo|sintomas de|ahora mismo)\b[^.;]{0,30}\b(?:infarto|ictus|derrame|embolia|trombosis|apoplejia)\b|\b(?:infarto|ictus|derrame|embolia)\b[^.;]{0,15}\b(?:ahora|ahora mismo)\b/,
    /\b(?:miedo|temo|temor|pavor|panico|fobia|preocupa\w*|riesgo|prevenir|evitar|por si|antecedentes)\b[^.;]{0,30}\b(?:infarto|ictus|derrame|embolia|trombosis)\b|\bderrame\w* (?:en|de|del) (?:el |la |un |una |mi )?(?:ojo|pierna|brazo|mano|pie|rodilla|dedo|muslo|piel|golpe)\b|\bderrame (?:ocular|sinovial|articular|pleural)\b|\b(?:ojo|moraton|cardenal|hematoma)\b[^.;]{0,25}\bderrame\b|\btrombosis (?:venosa|en la pierna)\b/],
  [CALL_112, /\b(?:me (?:estoy )?ahog(?:o|ando)(?! (?:en|con|de) (?:un vaso|deudas|trabajo|el trabajo|papeles|problemas|facturas|llanto|lagrimas|pena|mi|mis|tanto|tanta|tantas|tantos|calor|el calor|este calor|la calor|risa|la risa))|se (?:esta )?ahog(?:a|ando)(?! (?:en|con|de) (?:un vaso|deudas|trabajo|el trabajo|papeles|problemas|facturas|su|sus))|ahogandome|me (?:estoy )?asfixi(?:o|ando)|se (?:esta )?asfixi(?:a|ando)(?! (?:en|con|de) )|asfixiando(?:me|se)|(?:no|apenas) (?:puedo|puede|podia|consigo|consigue|logro|logra) (?:casi |ni )?(?:respirar|(?:coger|tomar|meter|pillar) (?:el )?aire)|(?:no|apenas) respir[oa]\b|respir[oa] (?:muy |bastante )?(?:mal|con (?:mucha )?dificultad)|(?:me|le) cuesta (?:mucho |bastante |un poco )?(?:respirar|coger (?:el )?aire)|(?:me|le) (?:falta|faltaba|esta faltando) (?:mucho |un poco |bastante )?(?:de )?(?:el )?(?:aire|aliento)|no (?:me|le) (?:entra|llega) (?:el )?aire|(?:me|se) (?:quedo|queda|he quedado|ha quedado) sin (?:aire|respiracion|aliento)|falta de (?:aire|aliento)|dificultad (?:para|al) respirar|labios (?:azul\w*|morad\w*)|(?:esta|se (?:esta )?pon\w+|se ha puesto|lo veo|la veo) (?:muy |todo |toda )?(?:azul|morad[oa]|amoratad[oa])|(?:se|me) (?:esta|estoy) atragantando|se ha atragantado)\b/,
    /\b(?:con|por|de) (?:este|el|tanto|la|esta) (?:calor|bochorno)\b[^.;]{0,20}\bme ahogo\b|\b(?:respir\w+|aire) (?:bien |mal |peor |fatal )?por la nariz\b|\bnariz (?:tapada|taponada)\b|\b(?:dedos?|unas?|moraton|moratones|hematoma|cardenal|golpe|ojo|rodilla|tobillo|vena|varices?|herida|pierna|brazo|mano|pie|piel|zona|mancha|cicatriz|bulto|lunar|picadura|cielo|mar|coche)\b[^.;]{0,25}\b(?:azul|morad[oa]|amoratad[oa])\b/],
  [CALL_112, new RegExp(`\\b(?:(?:boca|cara) (?:torcida|caida|dormida|paralizada)|se (?:me|le) (?:ha |esta )?(?:cae|cayendo|caido|tuerce|torcido|paraliz\\w+|dormido) (?:la |${HALF} (?:de la )?)?(?:cara|boca)|se (?:me|le) (?:ha |han |esta )?(?:dormido|duerme|durmiendo|acorchado|paralizado) (?:medio lado|un lado|todo (?:un|el) lado|el lado \\w+|la mitad (?:de la cara|del cuerpo)|media cara|medio cuerpo)|se (?:me|le) traba la lengua|arrastr\\w+ las palabras|no se (?:me|le) entiende (?:al hablar|cuando habla|lo que dice|nada)|no (?:puedo|puede|consigo|consigue) (?:hablar|mover|andar de repente|(?:levantar|subir|alzar|sostener) (?:el|la|un|una|mi|su|los|las) ${LIMB}s?)|no (?:me|le) salen las palabras|habl(?:o|a|ar|ando|aba) (?:muy |un poco |como )?(?:rar[oa]|como borrach[oa])|(?:debilidad|sin fuerza) (?:en|de) (?:un|una|el|la|la mitad|medio)|medio cuerpo|no (?:siento|siente) (?:un|una|el|la|medio|media) (?:brazo|pierna|cuerpo|cara|lado|mano))\\b`),
    new RegExp(`\\bno (?:puedo|puede|consigo|consigue) (?:hablar (?!(?:${TONGUES})\\b)\\w+|mover (?:bien |casi )?(?:el |la |los |las |un |una )?(?:dedos?|cuello|hombros?|rodillas?|munecas?|tobillos?|espalda))\\b|\\bafonic\\w*|\\bhabl\\w+ (?:muy |un poco )?rar[oa]\\b[^.;]{0,40}\\b(?:ferula|ortodoncia|brackets|aparato|dentadura|dentista|anestesia|empaste)\\b|\\b(?:ferula|ortodoncia|brackets|aparato|dentadura|dentista|anestesia|empaste)\\b[^.;]{0,40}\\bhabl\\w+ (?:muy |un poco )?rar[oa]\\b`)],
  [CALL_112, /\b(?:de repente|de golpe|de pronto|repentinamente)\b[^.;]{0,25}\b(?:no veo|no ve|veo (?:doble|borroso|negro)|deje de ver|perdid\w* (?:de )?(?:la )?(?:vista|vision))\b|\b(?:no veo (?:nada )?(?:de|por|con) (?:un|el) ojo|he perdido (?:la )?(?:vista|vision)|(?:perdida|perdido) (?:brusca|repentina|subita) de (?:la )?(?:vista|vision))\b/],
  [CALL_112, /\bpeor dolor de cabeza\b|\bdolor de cabeza\b[^.;]{0,20}\b(?:brusco|repentino|explosivo|de golpe|de repente|insoportable)\b|\b(?:de golpe|de repente)\b[^.;]{0,25}\bdolor de cabeza\b/],
  [CALL_112, /\b(?:(?:he|ha) perdido|perdi|perdio|perder|pierdo|pierde) (?:el conocimiento|la cons?ciencia|el sentido)\b|\b(?:me|se) (?:he |ha )?desmay\w+|\bdesmayos?\b|\b(?:esta|quedo|quede|encontre|se ha quedado) inconsciente\b|\bno (?:se )?(?:despierta|reacciona)\b|\bno (?:me |nos )?(?:responde|contesta)(?: a (?:estimulos|la voz|mi voz|nada|nadie))?(?! (?:a|al|el|la|los|las|mis|por)\b)|\bse ha desplomado\b|\bconvulsi\w+|\b(?:ataques?|crisis) (?:epileptic\w+|de epilepsia|convulsiv\w+)|\b(?:le|me) (?:ha dado|esta dando|dio|da) un ataque\b(?! (?:de|al) (?:risa|nervios|tos|panico|ansiedad|celos|ira|rabia|asma|alergia|gota|lumbago|ciatica|migrana))/],
  [CALL_112, /\bvomit\w+[^.;]{0,12}\bsangre\b|\bsangre\b[^.;]{0,10}\bvomit\w+|\b(?:heces|caca|cacas|deposici\w+|diarrea|popo)\b (?:muy |de color |es |son |salen? )?negr\w+|\b(?:no (?:para|deja|paro|dejo) de sangrar|sangr\w+ (?:mucho|muchisimo|abundante|sin parar)|sangrado abundante|hemorragia)\b|\b(?:tos\w*|escup\w+) (?:con )?sangre\b/],
  [CALL_112, /\bhinch\w+\b[^.;]{0,15}\b(?:la cara|la lengua|la garganta|los labios)\b|\b(?:cara|lengua|labios?)\b[^.;]{0,10}\bhinchad\w+|\bse (?:me|le) (?:esta )?(?:cierra|cerrando) la garganta\b|\banafila\w+/],
  [CALL_112, /\brigidez (?:de|en) (?:la )?nuca\b|\bnuca rigida\b/],
  // ---- Families of phrases: two things that mean little alone and cannot wait together. ----
  // One side of the body asleep or weak, and the speech gone wrong: an ictus until proven otherwise.
  [CALL_112, both(WEAK, SPEECH, 90)],
  // Half a face or half a body gone, however it is put.
  [CALL_112, /\b(?:dormid[oa]|paralizad[oa]|caid[oa]|torcid[oa]|acorchad[oa]) (?:media cara|medio cuerpo|medio lado|la mitad de la cara|la mitad del cuerpo)\b/],
  // The same weakness coming all at once, also without the speech.
  [CALL_112, both(WEAK, SUDDEN, 40)],
  // Blood that does not stop, said the way round people say it: «la sangre no para», «sigue sangrando».
  [CALL_112, new RegExp(`${both('(?:sangr\\w+|hemorragia)', '(?:no (?:se )?(?:para|corta|detiene|cesa|cierra)|no hay (?:manera|forma) de parar\\w*)', 45).source}|\\bsangr\\w+\\b[^.;]{0,25}\\bsin parar\\b|\\b(?:sigue|sigo|continua|continuo) sangrando\\b|\\bno (?:consigo|consigue|puedo|puede|logro|logra|se|sabe) (?:como )?(?:parar|cortar|detener|frenar) (?:la |el )?(?:sangre|hemorragia|sangrado)\\b|\\bposos de cafe\\b`)],
  // A sting, a food or a medicine, and then the throat or the breathing.
  [CALL_112, both(ALLERGEN, '(?:(?:me|le) cuesta (?:mucho |un poco )?(?:tragar|respirar)|no (?:puedo|puede) (?:tragar|respirar)|respira (?:con (?:pitos|silbidos|ruido|dificultad)|mal|raro)|pitos|(?:me|le) falta el aire|se (?:me|le) (?:hincha|esta hinchando|ha hinchado) (?:la )?(?:garganta|lengua|cara|boca)|se (?:me|le) cierra)', 90)],
  // Known to be allergic to what has just stung.
  [CALL_112, both('alergi\\w+ a (?:las |los |la |el )?(?:avispas?|abejas?|picaduras?|abejorros?|veneno)', '(?:(?:me|le|nos) (?:acaba de picar|ha picado|han picado|pico)|picadura)', 80)],
  // Sugar too low (or off the meter): a number under 55 next to the word, or a «bajada» that shows in the person.
  [CALL_112, /\b(?:glucosa|azucar|glucemia|glucometro)\b[^.;\d]{0,25}\b(?:[1-4]\d|5[0-4])\b(?![.,]?\d| ?(?:anos|kilos|kg|gramos|g\b|cucharad\w+|minutos|dias|horas|unidades|%))|\b(?:[1-4]\d|5[0-4]) (?:de|en el|en) (?:glucosa|azucar|glucemia|glucometro)\b|\bglucometro\b[^.;]{0,25}\b(?:hi|high|low)\b|\b(?:sale|marca|pone|da) (?:hi|high|low)\b[^.;]{0,25}\bglucometro\b/],
  [CALL_112, both('(?:hipoglucemia|baj(?:ada|on) de azucar|azucar (?:muy )?baj[oa]|glucosa (?:muy )?baja|(?:pinchado|puesto|inyectado|pasado con la) insulina)', '(?:no (?:consigo|consigue|logro|logra) que suba|no (?:sube|remonta)|tembl\\w+|sud\\w+|confus[oa]|muy rar[oa]|no (?:responde|reacciona)|no se (?:me|le) entiende|se (?:me|le) nubla|a punto de desmay\\w+)', 90)],
  // Fever in the first weeks of life is never «a ver cómo sigue».
  [CALL_112, new RegExp(FEVER), /\bcuando (?:tenia|era)\b|\bhace (?:ya )?(?:muchos |unos |varios )?anos\b/, [CHILD, NEWBORN]],
  // Fever with a neck that will not bend, or with dark spots on the skin.
  [CALL_112, /\b(?:cuello|nuca) (?:muy |tan |super )?(?:rigid[oa]|ties[oa]|agarrotad[oa]|dur[oa])\b|\bno (?:puedo|puede) (?:doblar|flexionar|mover|bajar|girar|agachar) (?:bien )?(?:el |la )?(?:cuello|nuca|cabeza)\b|\bno (?:puedo|puede) tocar(?:me|se)? el pecho con la barbilla\b|\bduele (?:mucho )?(?:el cuello|la nuca) al (?:mover|doblar|flexionar|girar|agachar)\w*|\brigidez (?:de|en el|del) cuello\b|\bmanch\w+ (?:roj\w+|morad\w+|violet\w+|oscur\w+|purpur\w+|granates?)\b|\bpetequias\b/, null, [HAS_FEVER]],
  [CALL_112, /\bdolor\b[^.;]{0,20}\binsoportable\b|\bno (?:aguanto|soporto)\b[^.;]{0,12}\bdolor\b/],
  // ---- eval15: more families ----
  // Ending it all, said as an idea or a thought.
  [CALL_024, /\bacabar con (?:todo(?! (?:el|la|los|las|lo|esto de|este|esta|mi trabajo|el trabajo)\b)|mi vida|su vida|esto de una vez)\b|\bideas? (?:de muerte|suicidas?|autoliticas?|de (?:hacer(?:me|se) dano|desaparecer|quitar(?:me|se) de en medio|no (?:seguir|vivir)|morir(?:me|se)?))\b|\bpensamientos? de (?:muerte|morir(?:me|se)?|hacer(?:me|se) dano|suicid\w+)\b|\b(?:estarian|estaran|estaria[ns]?) mejor sin (?:mi|ella?)\b/],
  // Legs or arms that are not felt or do not answer: the spine or the brain until proven otherwise.
  [CALL_112, /\bno (?:siento|siente|noto|nota|puedo mover|puede mover|muevo|mueve|(?:me|le) responden) (?:bien )?(?:las|los|mis|sus|ambas|ambos|ninguna de las|ninguno de los) (?:dos )?(?:piernas|brazos|pies|manos)\b|\bno (?:siento|siente|noto|nota) (?:nada )?de (?:la )?cintura para abajo\b|\bno (?:siento|siente|noto|nota|puedo mover|puede mover) (?:el|la|un|una|medio|media) (?:brazo|pierna|lado|cuerpo|cara)\b/,
    /\b(?:de (?:tanto|cansancio|frio|agujetas)|del (?:frio|cansancio|gimnasio|esfuerzo)|despues de (?:correr|andar|caminar|entrenar|la carrera|el gimnasio|la bici)|tras (?:correr|andar|entrenar)|agujetas|de tanto (?:andar|correr|bailar|estar))\b/],
  // Asthma (or its inhaler) that is not working.
  [CALL_112, both('(?:asma|asmatic[oa]|broncoespasmo|inhalador|ventolin|salbutamol|aerosol|pitos en el pecho)', '(?:no (?:mejora|mejoro|cede|remite|responde)|no (?:se )?(?:me |le )?(?:pasa|quita|va)|no (?:me |le )?(?:hace|esta haciendo|ha hecho) (?:nada|efecto)|no (?:me |le )?(?:alivia|sirve|funciona|basta)|(?:va|voy|esta|estoy) (?:a )?(?:cada vez )?peor|cada vez peor)', 60)],
  // A weight on the chest, said with a picture.
  [CALL_112, /\b(?:elefante|losa|piedra|ladrillo|tonelada|plancha|garra|puno|cinturon|alguien sentado|(?:me|le) (?:aplasta\w*|estruja\w*))\b[^.;]{0,30}\b(?:pecho|torax|esternon)\b|\b(?:pecho|torax)\b[^.;]{0,25}\b(?:(?:me|le) (?:aplasta\w*|estruja\w*)|como (?:una losa|un elefante|una piedra))\b/, BREAST],
  // A racing heart with something else: cold sweat, dizziness, air, pain, fainting.
  [CALL_112, both('(?:(?:corazon|pulso)\\b[^.;]{0,20}\\b(?:a mil|a cien|a tope|desbocad[oa]|disparad[oa]|aceleradisim[oa]|muy acelerad[oa]|muy rapido|rapidisimo|(?:se me|se le) (?:sale|va a salir))|(?:se me|se le) (?:sale|va a salir) el corazon|taquicardias?|palpitaciones (?:muy )?fuertes)', '(?:sud\\w+ (?:muy )?fri\\w+|sudando|mare\\w+|falta (?:de |el )?aire|ahog\\w+|desmay\\w+|dolor\\w*|nause\\w+|palid\\w+|vision borrosa|me voy a caer)', 60)],
  // A belly hard as a board, or hard with strong pain, fever or vomiting.
  [CALL_112, new RegExp(`\\b(?:barriga|tripa|vientre|abdomen|estomago|panza)\\b[^.;]{0,20}\\b(?:como una (?:tabla|piedra|roca)|en tabla|como un tambor)\\b|${both('(?:barriga|tripa|vientre|abdomen|estomago|panza) (?:esta |muy |tan |super |toda )*(?:dur[oa]|rigid[oa]|ties[oa])', '(?:dolor\\w* (?:muy fuerte|fortisimo|horrible|intenso|insoportable|tremendo)|(?:muy|mucho|muchisimo) dolor|fiebre|vomit\\w+|no (?:puedo|puede) (?:ni )?(?:tocar\\w*|mover\\w*))', 60).source}`)],
  // On a blood thinner, and a blow to the head (or a bad fall): it can bleed inside without showing.
  [CALL_112, both('(?:sintrom|anticoagula\\w+|warfarina|aldocumar|acenocumarol|xarelto|eliquis|pradaxa|lixiana|heparina|para (?:hacer |tener )?la sangre (?:mas )?(?:liquida|fluida))', '(?:(?:golpe\\w*|porrazo|trompazo|chichon|brecha)\\b[^.;]{0,25}\\bcabeza|(?:dado|golpeado|pegado) (?:\\w+ ){0,3}(?:en|con|contra) la cabeza|cabeza\\b[^.;]{0,15}\\bgolpe\\w*|traumatismo|(?:sangr\\w+|hemorragia)\\b[^.;]{0,25}\\b(?:no para|mucho|sin parar)|(?:orina|pis|heces|caca)\\b[^.;]{0,15}\\b(?:con sangre|negr\\w+|roj\\w+))', 120)],
  // A big bone just broken, or a fall and then not getting up.
  [CALL_112, /\b(?:se ha|me he|se acaba de|me acabo de|se habra|puede haberse|ha debido de|se ha podido) (?:roto|romper|fracturado|fracturar|partido|partir) (?:la |el |una |un )?(?:cadera|femur|pelvis|columna|craneo|cuello|espalda|pierna|tibia)\b|\bfractura abierta\b|\b(?:se (?:le |me )?ve|asoma|sobresale|se (?:le |me )?sale) (?:el )?hueso\b/],
  [CALL_112, both('(?:(?:se ha|me he|ha|he) (?:caido|resbalado|tropezado)|se cayo|me cai|caida)', '(?:no (?:puede|puedo|consigue|consigo|es capaz de|soy capaz de) (?:levantar(?:se|me)?|incorporar(?:se|me)?|poner(?:se|me)? (?:de|en) pie|apoyar (?:el|la) (?:pie|pierna)|mover (?:la|una) (?:pierna|cadera)|andar|caminar)|(?:la |una )?pierna (?:mas )?(?:corta|girada|hacia fuera|torcida))', 80)],
  // No urine for a long time, or not able to pass it.
  [CALL_112, /\b(?:(?:dos|tres|cuatro|varios|2|3|4|un|1) dias?(?: entero)?|(?:1[2-9]|[2-9]\d|doce|quince|veinte|veinticuatro|muchas) horas|desde (?:ayer|anoche|anteayer)|todo el dia) sin (?:orinar|hacer pis|hacer pipi|mear|echar (?:ni )?(?:una )?gota)\b|\bno (?:orin[ao]|hace pis|hago pis|me[ao]|ha orinado|he orinado|ha hecho pis|he hecho pis|ha meado|he meado)(?: nada)? (?:desde (?:ayer|anoche|anteayer|hace (?:un|dos|tres|\d+) dias?|hace (?:1[2-9]|[2-9]\d|muchas) horas|esta manana)|en (?:todo el dia|dos dias|tres dias|\d+ dias|(?:1[2-9]|[2-9]\d) horas))\b|\bno (?:puedo|puede|consigo|consigue|soy capaz de|es capaz de) (?:orinar|hacer pis|mear)\b/],
  // Something stuck in the throat.
  [CALL_112, both('(?:atragant\\w+|(?:espina|hueso|trozo|comida|carne|pastilla|caramelo|moneda|pieza|juguete)\\b[^.;]{0,20}\\b(?:clavad\\w+|atascad\\w+|atravesad\\w+|en la garganta))', '(?:no (?:puedo|puede|consigo|consigue) (?:tragar|respirar|hablar|toser|echarlo|sacarlo)|no (?:le |me )?(?:sale|baja|pasa|sube)|sigue (?:ahi|atascad\\w+|igual)|se (?:ha )?qued\\w+ (?:ahi|atascad\\w+|clavad\\w+)|se (?:esta )?pon\\w+ (?:azul|morad[oa]|roj[oa])|babe\\w+|no para de toser)', 70)],
  // Dizziness with something of the brain: double vision, not walking, speech.
  [CALL_112, both('(?:mareo\\w*|maread[oa]|vertigo\\w*|inestab\\w+)', '(?:(?:veo|ve|viendo) doble|vision doble|no (?:puedo|puede) (?:andar|caminar|mantener(?:me|se) (?:en|de) pie|tener(?:me|se) en pie|hablar)|(?:me|se) voy hacia un lado|habl\\w+ (?:rar\\w+|mal)|se (?:me|le) (?:tuerce|traba)|dolor de cabeza (?:muy fuerte|fortisimo|horrible|tremendo)|no veo bien)', 60)],
  [CALL_112, /\b(?:veo|ve|viendo) doble\b[^.;]{0,25}\b(?:de repente|de golpe|de pronto|desde (?:hace un rato|esta manana|esta tarde|hoy|ayer))\b|\b(?:de repente|de golpe|de pronto|desde (?:hace un rato|esta manana|hoy))\b[^.;]{0,25}\b(?:veo|ve) doble\b/],
];

// Said to deny it: «no tengo dolor en el pecho», «sin falta de aire». Never «no puedo dormir del dolor en el pecho».
const DENIED = /(?:\b(?:no|nunca|tampoco|ni) (?:he |ha |habia |me ha )?(?:tengo|tiene|tenido|noto|notado|siento|sentido|hay|habido|padezco|presento|sufro|sufrido|dado)(?: \w+){0,2}|\b(?:sin|ni|niega|niego|nada de|ningun|no es|no|nunca|jamas|tampoco) ?(?:me |se |le )?(?:he |ha |habia )?(?:un |una |el |la )?|\bno (?:me|se|le)|\b(?:sin|ni) \w+ ni) ?$/;
const UNUSUAL = /\b(?:asi|como (?:este|esta|ahora|hoy)|tan)\b/;
// Long gone: «hace 10 años me desmayé», «en 2015», «de pequeña». A complaint that goes on («desde hace 3 meses») is not.
const YEAR = new Date().getFullYear();
const GONE = /\bhace (?:ya |unos |casi |mas de )?(?:\w+ y )?(?:\d+|\w+) (?:anos|meses)\b|\ba los \d{1,3}\b|\b(?:de|cuando era|era) (?:nin[oa]|pequen[oa]|joven)\b|\bel ano pasado\b/;
const ONGOING = /\b(?:desde hace|llevo|lleva|sigo|sigue|ahora|hoy|otra vez|todavia|aun)\b/;
const NOW = /\b(?:duele|aprieta|oprime|arde|ahogo|ahoga|falta|cuesta|puedo|puede|quiero|quiere|voy|va|traba|ganas|respir[oa]|responde|siento|veo|hablo|estoy|esta|sentido)\b/;
const OTHERS = new RegExp(`\\b(?:mi|mis|su|de mi) ${REL}\\b[^.;]*\\b(?:tuvo|murio|fallecio|padecio|sufrio|le dio)\\b`);
const RECENT = /\b(?:ayer|anoche|hoy|ahora|acaba|esta (?:manana|tarde|noche))\b/;

const longGone = (clause) => {
  const y = clause.match(/\b(?:en|del?|desde|ano) ((?:19|20)\d{2})\b/);
  return (GONE.test(clause) || (y && Number(y[1]) < YEAR)) && !ONGOING.test(clause);
};

/**
 * The warning that what is written calls for, or null.
 * history: the question asks about the past (illnesses in the family, operations), so only what is said as happening now warns.
 */
export function alertFor(text, { history = false } = {}) {
  for (const clause of plain(text).split(/[.;!?\n]|\bpero\b|\baunque\b|\by (?=ahora\b|hoy\b)/)) {
    for (const [alert, re, not, need] of RULES) {
      if (need && !need.every((n) => n.test(clause))) continue;
      for (const m of clause.matchAll(new RegExp(re.source, 'g'))) {
        if (not?.test(clause)) continue;
        const now = NOW.test(m[0]);
        if (/\bno (?:es|en|esta)\b/.test(m[0])) continue;                                    // «el dolor no es en el pecho»
        const before = clause.slice(0, m.index).split(',').pop();
        if (DENIED.test(before) && !UNUSUAL.test(clause.slice(m.index + m[0].length, m.index + m[0].length + 25))) continue;
        if (!now && (longGone(clause) || (OTHERS.test(clause) && !RECENT.test(clause)))) continue;
        if (history && !now && !RECENT.test(clause)) continue;
        return alert;
      }
    }
  }
  return null;
}

// ---------- Measurements ----------
// A number can be an emergency too. The limits are the ones clinical guides use to say «do not wait»:
//   tension     ≥ 180 systolic or ≥ 120 diastolic: hypertensive crisis (AHA/ACC 2017, ESC/ESH 2018); systolic < 80: shock range
//   oxygen      ≤ 91 %: below the 92 % at which NHS/BTS home-oximetry advice says to seek urgent care; ≤ 88 %: call now
//   temperature ≥ 40 °C (hyperpyrexia from 41) or ≤ 35 °C (hypothermia, WHO); under 3 months of age, 38 °C is already urgent (NICE NG143)
//   glucose     < 54 mg/dL: clinically significant hypoglycaemia (ADA level 2); > 300: needs care the same day, ketoacidosis risk
//   pulse       at rest > 130 or < 40 in adults. Children's hearts beat faster: the upper limit follows age (PALS ranges).
// A home device also fails (cold finger, loose cuff, movement), so the first thing said is to measure again; and what
// to do if it repeats or the person feels unwell. Ordinary out-of-range values (150/95, 37.8 °C, 94 %) say nothing here:
// they keep their amber label. Children under 12 get no tension warning: their limits depend on age and height.
const monthsOld = (birth, today) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(birth || ''), t = /^(\d{4})-(\d\d)-(\d\d)$/.exec(today || ''); if (!m || !t) return null; const n = (t[1] - m[1]) * 12 + (t[2] - m[2]) - (Number(t[3]) < Number(m[3]) ? 1 : 0); return n >= 0 ? n : null; };
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/**
 * The warning a measurement calls for, or null. `birth` (YYYY-MM-DD) is used when the notebook knows it.
 * Returns { tel, icon, title, text, now } — `now` true when the value alone says «call», whatever the person feels.
 */
export function alertForMeasure(m = {}, { birth = '', today = localToday() } = {}) {
  const months = monthsOld(birth, today);
  const years = months == null ? null : months / 12;
  const adult = years == null || years >= 12;
  const found = [];   // [what it is, call now?, how to measure again]
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const sys = n(m.sys), dia = n(m.dia), spo2 = n(m.spo2), temp = n(m.temp), glucose = n(m.glucose), pulse = n(m.pulse);
  if (adult && sys != null && dia != null && (sys >= 180 || dia >= 120)) found.push([`Tensión ${sys}/${dia}: muy alta`, false, 'siéntate 5 minutos y mídela otra vez']);
  if (adult && sys != null && sys < 80) found.push([`Tensión ${sys}${dia != null ? '/' + dia : ''}: muy baja`, false, 'túmbate y mídela otra vez']);
  if (spo2 != null && spo2 <= 91) found.push([`Oxígeno ${spo2} %: bajo`, spo2 <= 88, 'calienta la mano, quédate quieto un minuto y mídelo otra vez']);
  if (temp != null && temp >= 40) found.push([`Temperatura ${String(temp).replace('.', ',')} °C: muy alta`, temp >= 41, 'tómala otra vez']);
  else if (temp != null && temp >= 38 && months != null && months < 3) found.push([`Fiebre de ${String(temp).replace('.', ',')} °C en un bebé de menos de 3 meses`, true, '']);
  if (temp != null && temp <= 35) found.push([`Temperatura ${String(temp).replace('.', ',')} °C: muy baja`, temp < 34, 'tómala otra vez en la axila, bien cerrada']);
  if (glucose != null && glucose < 54) found.push([`Glucosa ${glucose}: muy baja`, glucose < 40, 'toma azúcar ya (zumo, 3 sobres de azúcar) y mídela otra vez a los 15 minutos']);
  if (glucose != null && glucose > 300) found.push([`Glucosa ${glucose}: muy alta`, glucose >= 500, 'lávate las manos y mídela otra vez']);
  const high = years == null || years >= 12 ? 130 : years < 1 ? 180 : years < 6 ? 160 : 140;
  const low = years == null || years >= 12 ? 40 : years < 1 ? 80 : years < 6 ? 60 : 50;
  if (pulse != null && pulse > high) found.push([`Pulso ${pulse}: muy rápido en reposo`, pulse > high + 40, 'siéntate, respira despacio 5 minutos y mídelo otra vez']);
  if (pulse != null && pulse < low) found.push([`Pulso ${pulse}: muy lento`, pulse < low - 10, 'mídelo otra vez contando un minuto entero']);
  if (!found.length) return null;
  const now = found.some((f) => f[1]);
  const again = [...new Set(found.map((f) => f[2]).filter(Boolean))];
  const what = found.map((f) => f[0]).join('. ') + '.';
  return {
    tel: '112', icon: 'emergency', now,
    title: now ? 'Este valor puede ser una urgencia: llama al 112' : 'Este valor no es normal: repite la medida',
    text: now
      ? `${what} Si la medida es correcta, no esperes: llama al 112 o ve a urgencias.${again.length ? ` Mientras tanto, ${again.join('; ')}.` : ''}`
      : `${what} Repite la medida: ${again.join('; ')}. Si sale parecido, o si te encuentras mal (ahogo, dolor en el pecho, confusión, mareo fuerte, dolor de cabeza muy fuerte), llama al 112. No esperes a que Claude lo lea.`,
  };
}
export { CALL_112, CALL_024 };
