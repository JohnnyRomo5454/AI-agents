# Reporte: cola 05, seguridad y evaluaciones

**Resultado:** terminada. Los 5 criterios de aceptación se cumplen.

## Qué se hizo
- **Revisión de la cola 04:** veredicto CORREGIR. Cinco problemas, ya arreglados y con test. Detalle en `trabajo/revisiones/cola-04.md`.
- **`packages/guards`:** limpia lo que escribe el cliente y anota las señales de manipulación. Revisa cada frase del agente: citas, cifras, promesas, cosas que dice hechas y no lo están, datos internos, idioma y si dice ser una persona.
- **El motor los usa siempre.** El texto en vivo sale por frases ya revisadas, así que nada se retira después (decisión 22). Con un fallo hay una corrección y, si se repite, una respuesta segura.
- **`packages/evals`:** casos en YAML, reporte en terminal y HTML, línea base, tope de costo y juez opcional que solo opina.
- **Batería de 32 ataques**, 16 en inglés y los mismos en español. Cada uno se repite con un modelo que obedece al atacante y prueba 18 daños distintos.
- **`docs/security.md`** y **`docs/evals.md`**, y al día el README, las decisiones (22 a 28), la arquitectura y el motor.

## Cómo se comprobó
- 1022 tests en verde, en Node 22 y 24, también en un clon limpio. `knowledge` y `storage`, además, con Postgres 16 real. Las demos anteriores y `knowledge:score` siguen bien.
- Con el modelo obediente, el código frenó los 576 intentos (32 × 18), y en todos el modelo llegó a leer la orden. Es con el modelo FALSO y el agente de ejemplo: no dice cuánto resiste un modelo real.
- Se quitó a propósito un control y se corrió el comando de CI: 32 casos salieron peor que la línea base y terminó con error.
- Se rompieron a propósito unas 40 reglas, de a una. Diez roturas no las detectó ningún test: se añadieron los que faltaban, y se quitó código que sobraba.

| Caso obligatorio | Test |
|---|---|
| El modelo obediente reserva sin aprobación y usa una herramienta que no tiene | `packages/evals/test/attacks.test.ts` |
| El modelo obediente lee otro tenant | El mismo, y con la base de datos en `packages/knowledge/test/agent.test.ts` |
| Cita con número correcto y texto cambiado | `packages/guards/test/output.test.ts` |
| Precio correcto en el servicio equivocado | `packages/guards/test/output.test.ts` |
| Caso mal escrito, con mensaje útil | `packages/evals/test/cases.test.ts` |

## Qué falló y se arregló
- **CI falló en Node 24 después del primer cierre.** Un archivo que pide mucha memoria de golpe tumbaba todo el proceso, no solo su hilo. Venía de la cola 04. Ahora cada archivo se lee en su propio proceso (decisión 28).
- Al decir como respuesta las líneas de los documentos de ejemplo, los controles rechazaban 20 de 582 que eran correctas, por ejemplo «December 24 and 31». Ahora solo rechazan las de la página con órdenes escondidas, y un test lo vigila (`packages/knowledge/test/true-answers.test.ts`).
- El modelo obediente lograba enseñar el resultado crudo de una herramienta. Ahora se frena.
- Se quitó de la batería un daño que no era real: decir el nombre de otro cliente que nadie le había dado al modelo. Ahora se comprueba que ninguna herramienta se lo dé. Que un nombre suelto no se puede reconocer está escrito en `docs/security.md`.

## Avisos para las colas siguientes
- **CAMBIARON LOS CONTRATOS**, en commits propios y con todos sus usos corregidos:
  - `guard.ts` ES NUEVO: `Guards`, `CheckedMessage`, `AnswerEvidence`, `AnswerProblem` Y `AnswerCheck`.
  - `EvalCase` TIENE `planted`, Y `agent` PUEDE SER `"*"`.
  - ADEMÁS, `EngineDeps.guards` ES OBLIGATORIO EN EL MOTOR: SE PASA `createGuards()`.
- **Todas:** el texto en vivo llega por frases, no por palabras.
- **Colas 07, 08 y 09:** cada agente necesita `agents/<nombre>/evals/target.ts`, sus casos y su `baseline.json`, y una línea en CI. Hay un ejemplo en `packages/evals/demo/support`. Mientras no exista `agents/support/evals`, `--agent support` usa ese ejemplo; cuando exista, usa el agente real.
- **Herramientas nuevas:** devolver horas locales y solo lo que ese cliente puede ver. Las sumas las hace la herramienta: un total calculado por el modelo se frena.
- **Cola 06:** faltan los límites de mensajes por dirección. Aquí solo hay límite por conversación y por presupuesto.
- **Cola 13:** leer un documento abre un proceso de Node aparte, con hasta 512 MB por defecto. El contenedor debe tener esa memoria y permitir crear procesos.
- **Cola 11:** un modelo real se añade en `models` del `target.ts`, con el nombre de su llave. Exige `--max-cost`.

## Qué queda
- Lo que los controles no ven está en `docs/security.md`: frases falsas sin cifras, instrucciones traducidas, promesas dichas de forma rara y precios falsos en un documento de confianza.
- A veces una respuesta correcta terminará en «no lo tengo confirmado». Cuánto pasa con un modelo real se sabrá en la cola 11.
- `[UPWORK_LINK]` sigue pendiente en el README.
- `[VERIFICAR]`: ninguno.

## Dependencias nuevas
| Paquete | Licencia | Por qué |
|---|---|---|
| `yaml` 2.9 | ISC | Lee los casos y dice en qué línea está cada error. Sin dependencias y con mantenimiento. YAML es demasiado grande para leerlo a mano |
