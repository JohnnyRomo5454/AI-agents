# Cola 08: Agente 2: recepcionista telefónica

**Modelo:** Opus 5.6 · **Esfuerzo:** Alto · **Siguiente:** `COLA-09`

## Objetivo
Construir `packages/voice` y `agents/receptionist/`: contesta llamadas, responde dudas, agenda y deja todo registrado.

## Antes de empezar
1. Lee `CLAUDE.md` y sigue su apartado «Al empezar».
2. Revisa la **cola 07** como dice `CLAUDE.md` y escribe `trabajo/revisiones/cola-07.md`. Si hay que corregir, corrige antes de seguir.
3. Para esta cola lee además: `voice.ts`, `business.ts` y `agents/support/` como molde.

## Qué hay que construir
### 1. Pasarela de voz
- Implementa el lado del negocio según `voice.ts`: eventos, herramientas y registro. El audio es de la plataforma.
- Las herramientas pasan por **el mismo** registro, permisos y límites del motor. No se duplica lógica.
- La respuesta a una herramienta tiene que ser rápida: tiempo máximo propio, y una frase de espera si no llega.
- Repeticiones de la plataforma: nunca dos citas.

### 2. Calendario
- `CalendarPort` falso y completo: duración por servicio, horario, descansos, feriados, zona horaria, margen entre visitas y cambio de horario de verano.
- Contract tests para los calendarios reales de la cola 12.
- Reserva atómica: entre ofrecer y confirmar, otro puede tomar el hueco. Se ofrece el siguiente.

### 3. Hablar, no escribir
- Fechas, horas, precios y teléfonos dichos como los dice una persona, en los dos idiomas. Sin listas, enlaces ni símbolos.
- Lectura de datos dudosos: repetir el teléfono, deletrear el correo.
- "Mañana", "el martes", "a las 3", "a fin de mes": se interpretan en código con la zona del negocio, y se confirman con la fecha completa.
- Máximo 2 o 3 opciones por vez.

### 4. Conversación
- Se presenta como asistente de IA y avisa si la llamada se graba.
- Reservar, cambiar, cancelar, preguntas frecuentes, tomar un recado y pasar a una persona. Fuera de horario, recado.
- Emergencia (fuga de gas, herido): indica llamar a emergencias y transfiere. No intenta resolverla.
- Para ver o mover una cita hace falta más que el número que llama, porque se puede falsificar.
- Silencio, ruido, buzón de voz y número equivocado.

### 5. Después de la llamada
- Resumen, motivo, resultado y próximos pasos en la conversación, y lead o nota por `CrmPort`. Los datos salen de las herramientas ejecutadas, no de lo que la IA cree que pasó.

### 6. Simulador
- Llamadas de guion con tiempos, interrupciones, silencios y errores de transcripción ("Laura" → "Lora", "fifteen" → "fifty").
- `npm run demo:receptionist`: la llamada se ve en la terminal y en una página web con la transcripción, las herramientas y el calendario cambiando. La página puede leerla con la voz del navegador, para el video.

## Casos que deben tener test
Además de los normales:
- La persona interrumpe durante la confirmación.
- Cambia de idea después de confirmar.
- La llamada se corta antes, durante y después de reservar.
- "A las 3" sin decir mañana o tarde.
- Reserva el día del cambio de hora.
- Dos llamadas por el último hueco.
- `call_ended` llega antes que la última herramienta.

## Fuera de alcance
Llamadas salientes (decisión 9) y adaptadores reales de Retell y Vapi (cola 11).

## Criterios de aceptación
- 35 evaluaciones como mínimo, incluidos los ataques comunes.
- Ningún camino crea dos citas ni confirma una que no existe.
- README con los mismos apartados que el agente 1 y una sección honesta: qué falta para ponerlo en un teléfono real y cuánto depende del proveedor.
- Los casos de la lista anterior tienen test.
- `npm run check` en verde y las demos de colas anteriores siguen funcionando.

## Cierre
Sigue «Al terminar» de `CLAUDE.md`. Responde con 5 líneas en español: qué se hizo, veredicto de la revisión, qué quedó pendiente, en qué rama está y cuál sigue.
