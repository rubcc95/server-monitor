# Changelog

## 0.0.4

### Novedades
- **Umbrales de alerta configurables:** ahora puedes elegir en Ajustes de cada servidor cuántos latidos fallidos disparan el aviso (**Fallos para aviso**, por defecto `2`) y cuántos marcan caída (**Fallos para caída**, por defecto `3`). (Requiere actualizar el servidor)
- **Progreso de actualización:** la barra de descarga y el botón **Actualizar** aparecen junto a los controles de ventana para aplicar la nueva versión cuando tú pulses.
- **Abrir directo en Dashboard:** el ejecutable de escritorio acepta los argumentos `-d` y `--dashboard` (útil para accesos directos e inicio automático).
- **Modal de novedades:** muestra los cambios de la nueva versión la primera vez que abres la app tras actualizar.

### Mejoras
- **Colores de alerta `warn`:** las tarjetas de aviso en el dashboard ahora tienen fondo amarillo oscuro, y el badge **Alerta activa** coincide con el color del nivel (`warn` amarillo, `error` rojo, `info` azul).
- **Histórico y retención optimizados:** se reutilizan puntos entre `1 h`, `24 h` y `1 semana` (`100 + 96 + 86 = 282` máx.) y se compactan automáticamente los snapshots antiguos preservando los huecos de caída. Intervalo mínimo ajustado a `36 s`. (Requiere actualizar el servidor)
- **Etiquetas de gráficas:** formato `HH:MM` en la ventana de `1 h` y `DD/MM` en `24 h` y `1 semana`.
- **Agente Daemon:** al bajar el intervalo de sondeo desde la app, se aplica en el siguiente latido sin esperar el intervalo anterior. (Requiere actualizar el demonio)

## 0.0.3

- Autoactualización de daemon desde GitHub Releases y mejoras en la selección de versión.
- Lectura de versión desde `package.json` al firmar el APK de Android.
