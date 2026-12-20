"""Controles de regresión para las dos correcciones de la migración."""
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

API = Path(__file__).resolve().parents[2] / 'App' / 'catalog-api'
sys.path.insert(0, str(API))
import catalog_store as cs
import catalog_api


class Respaldo(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.raiz = Path(tmp.name)
        self.json = self.raiz / 'catalog.json'
        self.store = cs.Store(self.raiz / 'catalog.db', self.json)
        self.addCleanup(self.cancelar)
        for attr, value in [('EXPORT_DELAY', 60), ('EXPORT_RETRY_SECONDS', 0.01)]:
            change = patch.object(cs, attr, value)
            change.start()
            self.addCleanup(change.stop)
        self.guardar(1)
        self.store.flush()

    def cancelar(self):
        with self.store.lock:
            if self.store._export_timer:
                self.store._export_timer.cancel()

    def guardar(self, rev):
        self.store.save({'rev': rev, 'songs': [{'key': 'prueba', 'title': 'Canción ' + str(rev)}]})

    def leer(self):
        return json.loads(self.json.read_text(encoding='utf-8'))

    def test_bloqueo_breve(self):
        self.guardar(2)
        replace = os.replace
        llamadas = []

        def ocupado(tmp, dest):
            llamadas.append(dest)
            if len(llamadas) < 3:
                raise PermissionError('Archivo en uso')
            replace(tmp, dest)

        with patch.object(cs.os, 'replace', side_effect=ocupado):
            self.store.flush()
        self.assertEqual(len(llamadas), 3)
        self.assertEqual(self.leer(), self.store.load())
        self.assertEqual(self.leer()['rev'], 2)

    def test_bloqueo_persistente_y_reintento_sin_editar(self):
        self.guardar(2)
        with patch.object(cs.os, 'replace', side_effect=PermissionError()) as reemplazo:
            with self.assertLogs(cs.logger, level='ERROR'), self.assertRaises(PermissionError):
                self.store.flush()
            self.assertEqual(reemplazo.call_count, cs.EXPORT_ATTEMPTS)
        self.assertEqual(self.leer()['rev'], 1)
        self.assertEqual(self.store.load()['rev'], 2)
        self.assertFalse(list(self.raiz.glob('.catalog-*.tmp')))
        self.store.flush()
        self.assertEqual(self.leer(), self.store.load())

    def test_edicion_mientras_se_exporta(self):
        self.guardar(2)
        replace = os.replace
        def editar(tmp, dest):
            self.guardar(3)
            replace(tmp, dest)
        with patch.object(cs.os, 'replace', side_effect=editar):
            self.store.flush()
        self.store.flush()
        self.assertEqual(self.leer()['rev'], 3)
        self.assertEqual(self.leer(), self.store.load())

    def test_no_confirmar_json_discrepante(self):
        self.guardar(2)
        with patch.object(cs.os, 'replace', return_value=None):
            with self.assertLogs(cs.logger, level='ERROR'), self.assertRaises(OSError):
                self.store.flush()
        self.store.flush()
        self.assertEqual(self.leer()['rev'], 2)

    @unittest.skipUnless(os.name == 'nt', 'El bloqueo de reemplazo es propio de Windows')
    def test_archivo_real_abierto_en_windows(self):
        with self.json.open('rb'), self.assertLogs(cs.logger, level='ERROR'):
            with patch.object(cs, 'EXPORT_DELAY', 0.05):
                self.guardar(2)
                timer = self.store._export_timer
                timer.join(5)
                self.assertFalse(timer.is_alive())
                self.assertEqual(self.leer()['rev'], 1)
        self.store.flush()
        self.assertEqual(self.leer(), self.store.load())
        self.assertEqual(self.leer()['rev'], 2)


class Eventos(unittest.TestCase):
    def test_fin_del_canal_no_reutiliza_la_conexion(self):
        class Cliente:
            path = '/api/multiroom/events?deviceId=prueba'
            close_connection = False
            def send_response(self, *args): pass
            def send_header(self, *args): pass
            def end_headers(self): pass
            @property
            def wfile(self): raise ConnectionAbortedError()
        cliente = Cliente()
        catalog_api.H.multiroom_events(cliente)
        self.assertTrue(cliente.close_connection)

