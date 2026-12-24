# Piezas de portafolio

[In English](portafolio.md)

Cuatro piezas para el portafolio. Todas son **proyectos propios de demostración**, con empresas y datos inventados y un modelo de IA falso. Ningún cliente las ha usado todavía: dilo en cada pieza.

**Demo en vivo:** https://johnnyromo5454.github.io/agents/#es (llamada, chat y factura). Sigue reglas fijas en el navegador para enseñar el comportamiento y no corre el código de este repositorio.

## 1. Asistente de web y mensajería

**Título:** Chat con IA que contesta con tus documentos y enseña la fuente

**Problema.** Las mismas preguntas todos los días: precios, horarios, zonas. Alguien deja su trabajo para contestar, o nadie contesta hasta mañana. Un bot que inventa un precio es peor que no tener bot.

**Solución.** Un asistente que contesta con los documentos del negocio, muestra de dónde sale cada respuesta, frena un precio que no esté en ellos, envía una solicitud solo después del sí del cliente y pasa a una persona cuando no sabe.

**Qué mostrar**
- [El chat con un precio y su fuente](../docs/images/support-desktop.png) y [la persona que toma la conversación](../docs/images/support-person.png).
- Corre `npm run demo:support` y pregunta «¿Cuánto cuesta una limpieza profunda?» y luego «¿Limpian piscinas?».
- [Lo que hace y lo que no](../agents/support/README.es.md).

## 2. Recepcionista telefónico

**Título:** Recepcionista con IA que agenda con el cliente en la línea

**Problema.** Quien está en un trabajo no puede contestar. La llamada va al buzón y el cliente llama a la siguiente empresa.

**Solución.** Dice que es una IA, agenda, mueve y cancela en un calendario, repite todo antes de hacerlo, pasa las urgencias a quien está de guardia y deja cada llamada escrita.

**Qué mostrar**
- [Una llamada y el calendario](../docs/images/receptionist-booking.png) y [una llamada que se corta después del sí](../docs/images/receptionist-cut.png).
- Corre `npm run demo:receptionist`.
- Dilo claro: las llamadas son simuladas. [Lo que falta para una línea real](../agents/receptionist/README.es.md).

## 3. Lector de documentos

**Título:** Facturas y formularios a datos, y las dudas a una persona

**Problema.** Pasar facturas de proveedores a mano lleva horas, y el error aparece cuando ya se pagó.

**Solución.** Lee cada dato con las palabras de donde salió, lo comprueba con código y reglas del negocio y deja en espera lo dudoso para una persona. Lo aprobado sale una sola vez.

**Qué mostrar**
- [Una fecha que se puede leer de dos formas, esperando a una persona](../docs/images/panel-review.png).
- Corre `npm run demo:documents` y `npm run documents:score`.
- Dilo claro: todavía sin escaneos reales ni modelo real.

## 4. El sistema completo

**Título:** De la primera pregunta al seguimiento

**Problema.** El chat, el teléfono, las facturas y el CRM son cuatro lugares que no se hablan.

**Solución.** Los asistentes hablan con los clientes y leen documentos, un panel lo muestra todo, y los prospectos siguen en [AI-automation](https://github.com/JohnnyRomo5454/AI-automation) para seguimiento y cobranza.

**Qué mostrar**
- Corre `npm run demo:all`: una pregunta, una llamada que agenda, una factura por aprobar y el panel con todo.
- [El puente con AI-automation](../examples/crm-bridge/README.md), probado con un CRM falso.
- [El panel](../docs/images/panel-home.png).
