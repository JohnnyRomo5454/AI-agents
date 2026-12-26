# Recepcionista telefónica

[Read in English](README.md)

Contesta las llamadas de un negocio, agenda en su calendario y deja cada llamada escrita para el equipo. Es la parte del negocio: el audio es de una plataforma como Retell o Vapi. El servidor está listo para contestar un número, [paso a paso](../../docs/phone-setup.es.md), y [todavía no lo ha hecho](#qué-falta-para-ponerla-en-un-teléfono-real).

![Una llamada a la que alguien le quita la hora: el calendario tiene las dos visitas](../../docs/images/receptionist-taken.png)

*Imagen real de la demo: `npm run demo:receptionist`. La empresa es inventada, quienes llaman siguen un guion y el modelo es de mentira.*

## El problema

Quien repara una caldera no puede contestar el teléfono. La llamada va al buzón, y esa persona llama a la siguiente empresa de la lista. Y cuando alguien contesta, la visita se apunta en un papel, dos personas reciben la misma hora, o se escribe "cincuenta" donde dijeron "quince".

## La solución

- **Contesta todas las llamadas**, a cualquier hora, y lo primero que dice es que es una IA y que la llamada se graba.
- **Agenda mientras hablan.** Lee todo de vuelta, y no reserva nada sin un sí.
- **Corrige lo que se oyó mal antes de que importe**: repite el teléfono por grupos, deletrea el correo y dice el día de la semana con la fecha.
- **Después de la llamada, el equipo tiene la ficha**: qué querían, qué se hizo de verdad y qué falta. También llega al CRM.
- **Una persona cuando toca**: si la piden, si no sabe, y enseguida en una emergencia.

## Qué hace y qué no hace

| Hace | No hace |
|---|---|
| Agenda, mueve y cancela visitas, en español e inglés | Llamar a nadie. Solo llamadas que entran |
| Ofrece tres horas como máximo, y las siguientes si alguien tomó la última | Ofrecer una hora que no está libre |
| Vuelve a preguntar si no quedó claro el día | Adivinar |
| Busca el "sí" en lo que dijo la persona | Creerle al modelo que dijeron que sí |
| Mueve o cancela solo con dos datos de la reserva, y avisa antes del cargo por tarde | Aceptar como prueba el número que llama: se puede falsificar |
| Responde precios, horarios y políticas con los documentos | Responder lo que los documentos no dicen |
| Pasa la llamada a una persona, o toma un mensaje si la oficina está cerrada | Dejar a alguien esperando a quien no está |
| En una emergencia, dice que llamen al 911 y pasa la llamada a quien está de guardia | Reemplazar a un servicio de emergencias |

**Todavía no:** no ha hablado en un teléfono real, ni con un modelo real, ni con clientes reales. Las pruebas demuestran lo que rodea al modelo, no lo natural que suena.

## Qué falta para ponerla en un teléfono real

| Falta | Depende de |
|---|---|
| Una primera llamada con la plataforma real. Lo que la recibe, la guarda y avisa al equipo [está hecho](../../docs/phone.md), y probado con peticiones hechas a mano | Una cuenta de Retell o Vapi |
| Un calendario, un modelo y un número de teléfono reales | Una conexión por cada uno, y las cuentas del negocio |
| Cuánto tarda en contestar, cómo oye con ruido o con acento, y cómo suena la voz | **Casi solo del proveedor** |
| Saber cuándo interrumpen y qué palabras se llegaron a oír | **Solo del proveedor** |
| Avisar de la grabación y guardarla como pide la ley de cada lugar | El negocio y el proveedor |

Antes de elegir proveedor hay que comprobar que cada petición trae lo que se ha dicho hasta ese momento. Sin eso, el código no puede comprobar un "sí", y no reserva nada. El detalle está en [el README en inglés](README.md#what-is-missing-to-put-it-on-a-real-phone).

## Demo

Necesitas Node.js 22.18 o más nuevo. Sin cuentas ni llaves.

```bash
npm ci
npm run demo:receptionist     # seis llamadas en la terminal, y después en http://localhost:3002
```

En la página, "Mueve una visita, en español" es la llamada en español, y "Voice on" la lee con las voces de tu navegador.

Cómo se pone en el teléfono de un negocio está en [la guía paso a paso](../../docs/phone-setup.es.md). Los costos y cómo se adapta, en [el README en inglés](README.md).
