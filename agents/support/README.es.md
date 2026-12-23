# Agente de soporte para la web

[Read in English](README.md)

Un chat para la web de un negocio. Responde con los documentos del negocio, muestra de dónde sale cada respuesta y llama a una persona cuando hace falta.

![El chat en español en la pantalla de un teléfono](../../docs/images/support-phone.png)

*Imagen real de la demo: `npm run demo:support`. La empresa es inventada y el modelo es de mentira.*

## El problema

Cada día llegan las mismas veinte preguntas: precios, horarios, "¿vienen a mi zona?", "¿cuándo es mi visita?". Alguien deja lo que hace para responderlas, o nadie responde hasta el día siguiente. Y un chatbot que inventa es peor: un precio equivocado es un precio que luego hay que discutir.

## La solución

- **Responde con tus documentos** (PDF, Word, páginas web, hojas de cálculo), y cada respuesta lleva su fuente: el documento, la página y las palabras.
- **Cuando no sabe, lo dice** y ofrece una persona. No adivina precios, horarios ni políticas.
- **Hace trámites pequeños**: consulta una visita a su dueño y recoge la solicitud de quien quiere un presupuesto.
- **Una persona sigue en el mismo chat**, con la conversación ya escrita. Se puede pedir en cualquier momento.

## Qué hace y qué no hace

| Hace | No hace |
|---|---|
| Responde con la fuente, en español e inglés, y cambia de idioma con el cliente | Responder en otros idiomas |
| Pregunta el tamaño de la casa cuando el precio depende de eso | Elegir por el cliente |
| Da la parte que sabe y dice cuál no sabe | Completar con lo que suena probable |
| Dice el día de una visita a quien tiene su código **y** su teléfono o correo. Tras 5 intentos en una hora, se detiene | Decir si un código es de otra persona |
| Envía al equipo la solicitud de un cliente nuevo, una sola vez, después de mostrar lo que va a enviar | Reservar una visita o prometer un día |
| Ayuda a quien tiene un problema, y llama a una persona si está enfadado o habla de abogados | Venderle algo |

**Todavía no:** no ha hablado con un modelo real ni con clientes reales. Las pruebas usan un modelo de mentira que sigue reglas: demuestran lo que rodea al modelo, no lo bien que escribe uno de verdad.

## Demo

Necesitas Node.js 22.18 o más nuevo. Sin cuentas ni llaves.

```bash
npm ci
npm run demo:support     # y abre http://localhost:3001/es/
```

Prueba "¿Cuánto cuesta una limpieza profunda?", "Quiero consultar mi visita JOB-1042" (su correo es `laura@example.test`) y "¿Tienen descuento para estudiantes?".

La instalación, los costos, cómo se adapta a tu negocio y el guion del video están en [el README en inglés](README.md).
