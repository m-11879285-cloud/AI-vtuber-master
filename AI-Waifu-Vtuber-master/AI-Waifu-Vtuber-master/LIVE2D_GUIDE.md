# Cara Menempatkan Model Live2D

Web UI Arona mendukung model Live2D (`.model3.json`). Tempatkan folder model ke:

```
static/live2d/model3.json
static/live2d/<texture>.png
static/live2d/<model>.moc3
static/live2d/<file susunan lainnya>
```

Pastikan di dalam `model3.json`, semua path merujuk nama file yang ada di folder yang sama
(misal `"textures": ["Arona.png"]` -> berarti file `static/live2d/Arona.png`).

## Langkah Membuat dari PNG Lapisan

PNG bagian-bagian (Face, Hair, Body, dst.) merupakan bahan mentah, bukan model Live2D.
Untuk menjadi model Live2D perlu di-rig:

1. **Live2D Cubism Editor** (gratis) -> https://www.live2d.com/en/download/cubism/
2. Import PNG lapisan Anda sebagai meshes, isi Material, Rigger, Modeling, lalu Motion.
3. Export: **File > Export for Runtime → .moc3** (menghasilkan `model3.json`, `.moc3`, dan texture).
4. Salin seluruh hasil export ke `static/live2d/`.

Setelah itu muat ulang halaman http://127.0.0.1:5000 — Arona akan muncul di sebelah kiri.

## Parameter Mulut

Saat Arona berbicara, mulut digerakkan dengan parameter `ParamMouthOpenY`.
Jika model Anda tidak punya parameter itu (atau bernama lain), ubah nama parameter di `static/app.js`.