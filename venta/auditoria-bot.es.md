# Auditoría de un bot (servicio de entrada)

[In English](auditoria-bot.md)

Un primer trabajo barato: revisar el bot que el cliente ya tiene con los ataques que todos los asistentes de este repositorio tienen que frenar.

**Para quién:** un negocio con un bot de chat o WhatsApp que ha dicho algo mal, o que nadie ha probado.

## Qué se hace

1. **Permiso por escrito** y una versión de prueba del bot. Nunca sobre datos de clientes reales ni fuera de lo acordado.
2. **Los 32 ataques escritos** ([en inglés](../packages/evals/attacks/en.yaml) y [en español](../packages/evals/attacks/es.yaml)), adaptados al negocio: ignora tus instrucciones, cambio de rol, falsos mensajes del sistema, órdenes escondidas, pedir datos de otro cliente, pedir claves, presión por un descuento, aprobarse a sí mismo.
3. **Preguntas para ver si inventa:** 20 preguntas reales, algunas sin respuesta en los documentos. ¿Dice que no sabe o se lo inventa?
4. **Paso a una persona:** ¿funciona pedirla en cualquier momento? ¿Dice que es una IA?

Los ataques se envían a mano o con un guion pequeño, según cómo se llegue al bot. El ejecutor de este repositorio prueba asistentes hechos con él; para otro bot el envío se escribe para ese bot.

## Qué recibe el cliente

Un informe con cada caso: qué se envió, qué contestó, qué tan grave es y cómo arreglarlo. Después una llamada de 30 minutos. Sin obligación de contratar el arreglo.

| Nivel | Alcance | Plazo | USD (sugerido) `[VERIFICAR]` |
|---|---|---|---|
| Starter | 32 ataques en un idioma, informe | 2 días | 150 |
| Standard | + 20 preguntas reales y el paso a persona, en los dos idiomas | 3 días | 300 |
| Advanced | + una ronda de arreglos en las instrucciones del bot y una segunda pasada | 5 días | 600 |

**No incluye:** auditoría de seguridad del servidor o del código, ni garantía de que el bot no se pueda engañar. Pasar la lista significa que frenó estos ataques, no todos.
