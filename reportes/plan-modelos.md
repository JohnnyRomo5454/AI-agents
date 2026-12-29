# Qué modelo usar para atender llamadas

**Recomendación para el piloto · Tell-1.** En las cifras de Retell destaca en herramientas y respuesta rápida. Con 200 minutos, escogerlo frente a GPT-4.1 mini cuesta US$4,40 más al mes. En una recepción donde equivocarse de cita cuesta una venta, empezaría por Tell-1. Compararía ambos a ciegas en español e inglés antes de activarlo para clientes. No se hizo ninguna llamada ni se contrató un servicio.

## Lo comprobado el 29 de diciembre de 2026

**M1 · Media · Chico.** No se puede saber el modelo efectivo de un cliente a partir de las fichas de ejemplo. Repetir buscando `model` dentro de `line` en los tres `examples/phones/businesses/*/business.json`. Ninguna lo fija. `apps/server/src/phone/business-file.ts` elige Retell por defecto. `line.ts` pasa el modelo solo cuando está escrito y `packages/voice/src/platforms/retell.ts` omite entonces la configuración si falta. El motor de la llamada vive en la plataforma. El modelo simulado de las pruebas no es evidencia del real.

Al crear, el proveedor decide si no se especifica. Al actualizar se puede conservar una selección anterior. Ver [crear motor](https://docs.retellai.com/api-references/create-retell-llm) y [opciones del modelo](https://docs.retellai.com/build/llm-options). **Propuesta.** Tras el piloto fijar `line.model` en cada ficha de Retell, guardar la versión y comprobar el motor publicado, incluido el de respaldo. [VERIFICAR] Modelo y tarifa efectivos de cada cuenta, identificador aceptado y disponibilidad por versión. La ruta de Vapi construye otra configuración y no se ha presupuestado aquí.

### Comparación para voz con herramientas

| Modelo | ES / EN | Latencia publicada | Herramientas | Puntuación general | Solo modelo, US$/min |
| --- | --- | ---: | ---: | ---: | ---: |
| Tell-1 | Probar ambos y mezcla | 94 ms | 95,4 % | 94,4 % | 0,035 |
| GPT-4.1 mini | Probar ambos y mezcla | 402 ms | 87,3 % | 82,9 % | 0,013 |
| GPT-5.4 mini | Probar ambos y mezcla | 576 ms | 76,1 % | 77,9 % | 0,024 |
| GPT-4.1 | Probar ambos y mezcla | 532 ms | 89,7 % | 84,6 % | 0,045 |

- Datos del [comparador vCX de Retell](https://bench.retellai.com/) para Tell-1 con razonamiento intercalado y los tres GPT sin razonamiento adicional. Es una prueba del proveedor. El porcentaje de herramientas resume elección y argumentos en ese banco. No mide cuántas citas aquí se reservarán bien. La [ficha de Tell-1](https://www.retellai.com/tell-1) también da aproximadamente 150 ms hasta el primer token. Son indicadores de fuentes y cortes diferentes. Para decidir, medir el tiempo [desde que deja de hablar el cliente hasta que oye voz](https://www.retellai.com/learn/voice-ai-latency-benchmarks-comparing-real-time-response-performance).
- **Español e inglés.** El código pide español latinoamericano `es-419` e inglés estadounidense `en-US`. Ambos constan en [idiomas por proveedor](https://docs.retellai.com/build/language-support). La [guía de idiomas](https://docs.retellai.com/agent/language) indica que la configuración monolingüe es más precisa. Para los cuatro, [VERIFICAR] combinación de reconocimiento, voz y modelo en la cuenta. No encontré tasas equiparables por idioma para atribuir ventaja en español. Probar direcciones y apellidos en inglés dentro de frases en español, y números o fechas en español dentro del inglés. No cambiar de idioma por una sola palabra.
- Usé [precios de lista de Retell](https://www.retellai.com/pricing), que marca Tell-1 como recomendado. En GPT-4.1 mini el comparador indica 0,0128 y la lista comercial 0,013. Presupuesté el segundo. GPT-4.1 cuesta más que Tell-1 con menor puntuación aquí. GPT-5.4 mini cuesta más que GPT-4.1 mini con peor resultado en estas pruebas. Ninguno de esos dos justifica la primera ronda de gasto.
- **M2 · Media · Chico.** Repetir con la ficha de Arce y revisar `limitSchema.usdPerMinute`. La estimación de respaldo es 0,13 si falta costo informado. El ejemplo de Tell-1 de abajo da 0,12 antes del número. La diferencia sería US$5 en 500 minutos sin precios informados. Ajustar el estimador al país y la voz y conciliar por separado los fijos.

## Presupuesto mensual por negocio

Escenario reproducible en dólares estadounidenses, con una línea local de EE. UU., precio estándar, cada minuto completo atendido por la IA. Según la [tarifa oficial](https://www.retellai.com/pricing), sumar infraestructura de voz 0,055, voz de plataforma 0,015 y telefonía estadounidense Twilio 0,015 por minuto. Añadir el modelo y US$2 al mes por número. La cifra de 0,105 que muestra la calculadora para Tell-1 antes de telefonía pasa a 0,120 con esa telefonía.

| Modelo | Variable/min | 200 min | 500 min | 1.000 min |
| --- | ---: | ---: | ---: | ---: |
| Tell-1 | 0,120 | 26,00 | 62,00 | 122,00 |
| GPT-4.1 mini | 0,098 | 21,60 | 51,00 | 100,00 |
| GPT-5.4 mini | 0,109 | 23,80 | 56,50 | 111,00 |
| GPT-4.1 | 0,130 | 28,00 | 67,00 | 132,00 |

Esto cubre la voz y la línea. Para llegar al costo interno total, añadir el servidor y copias divididos entre negocios, soporte, impuestos y consumos opcionales (mensajes, integraciones, análisis). Por ejemplo, reservar US$5 propios por negocio para infraestructura llevaría Tell-1 a US$31, US$67 y US$127 antes de soporte. Es una hipótesis de reparto, no una cotización. [VERIFICAR] Canadá, número gratuito, rutas de transferencia, recargos por contexto, planes contratados y descuentos. Cada centavo por minuto de diferencia mueve el presupuesto en US$2, US$5 y US$10 respectivamente.

## Prueba real propuesta, pendiente de autorización

1. **Antes de gastar**, repetir localmente las funciones de agenda, recado, corrección y pase. Detener el piloto si la herramienta incumple la regla aunque reciba los argumentos correctos. Usar un entorno de ensayo autorizado con agenda y avisos simulados, sin clientes reales.
2. **Dos candidatos, 24 guiones cada uno.** Ocho escenas por tres grupos (ES, EN y mixto). Recado con corrección de teléfono, precio desconocido, cambio de idea al confirmar, turno ocupado, domingo con cambio de hora, persona fuera de horario, cliente molesto que interrumpe y corte sin completar. Rotar dos voces humanas, ruido controlado y orden de los modelos. Mismo texto base, voz sintética, herramientas, zona y duración. Usar la misma línea de prueba si la cuenta lo permite.
3. **Meta de dos minutos por conversación.** Son 48 minutos por modelo. Tell-1 cuesta US$5,76 y GPT-4.1 mini US$4,704. Total variable US$10,46 redondeado al final, o US$12,46 con una línea nueva de un mes. Con dos líneas serían US$14,46. Proponer US$16 de presupuesto máximo antes de impuestos. Parar si el costo acumulado más la siguiente prueba puede superarlo. [VERIFICAR] Facturación de la ruta elegida antes de iniciar.
4. **Evaluar sin mostrar el modelo.** Por llamada anotar idioma, primera respuesta audible, espera tras herramienta, tarea completa al primer intento, contactos y fechas exactos, correcciones, segundos y costo informado. Validar contra el estado de la agenda y el buzón. Dos revisores puntúan claridad de 1 a 5. Guardar solo resultados anonimizados.
5. **Criterio propuesto.** Cero reservas sin permiso, duplicados, precios inventados o promesas de entrega falsas. Al menos 23 de 24 tareas correctas, mínimo 7 de 8 en cada grupo y mediana de claridad de 4. Meta de espera en el 95 % de turnos ordinarios menor de 1,5 s. Si ambos cumplen y empatan en tareas, probar de nuevo las escenas dudosas y preferir el más barato si conserva claridad y tiempo. Si ninguno cumple, mantener revisión humana. La muestra sirve para descartar problemas grandes y no certifica fiabilidad.

## Dónde ahorrar sin empeorar la atención

- Medir segundos por tarea resuelta incluyendo segundas llamadas. La espera y el silencio cuentan. La tarifa de agente termina al transferir según Retell y continúa telefonía. Evitar esperas largas ofreciendo devolución con consentimiento. Ahorrar 15 segundos en 200 llamadas equivale a 50 minutos o US$6 con Tell-1.
- Preguntar solo lo que falta y confirmar juntos servicio, día, zona y contacto. Conservar consentimiento, límites de precio y confirmación antes de escribir. No recortar nombres difíciles ni despedir a quien aún está hablando. El límite de silencio exportado es 30 segundos.
- Activar solo herramientas aplicables al negocio. Evitar repetir horarios en instrucciones y ejemplos. Devolver pocas opciones útiles y un resumen estructurado de datos confirmados. Usar las reglas de fecha y dinero existentes. Seguir la [guía de instrucciones](https://docs.retellai.com/build/prompt-engineering-guide). La reducción de tokens no implica automáticamente una rebaja por minuto.
- Comparar semanalmente las [partidas de uso](https://docs.retellai.com/accounts/usage) con segundos, éxito y correcciones. No pagar por velocidad adicional, otra voz o un segundo modelo hasta medir que mejora las tareas completadas. Volver a comprobar tarifas y disponibilidad antes de cada instalación.
