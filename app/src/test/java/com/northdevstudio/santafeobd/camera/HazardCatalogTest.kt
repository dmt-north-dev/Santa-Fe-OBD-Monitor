package com.northdevstudio.santafeobd.camera

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class HazardCatalogTest {
    @Test
    fun `every agreed hazard type has its label`() {
        val expected = mapOf(
            2 to "Пост ДПС",
            3 to "Стоп-линия",
            4 to "Секционная камера",
            5 to "Мобильная засада",
            6 to "Концентрация ДТП",
            7 to "Опасный переход",
            10 to "Комплекс",
            11 to "Полоса ОТ",
            12 to "Обочина",
            13 to "Разметка",
            14 to "Тоннель",
            15 to "Камера наблюдения",
            16 to "Муляж",
            18 to "Запрет остановки",
            41 to "Секционная камера",
            42 to "Секционная камера",
            43 to "Секционная камера",
            61 to "Дорожные работы",
            62 to "Неровность",
            63 to "Авария",
            64 to "Лежачий полицейский",
            65 to "Лежачий полицейский",
            66 to "Трамвайный переезд",
            103 to "Проезд без остановки",
            104 to "Скрытый патруль",
            105 to "Мобильная засада",
            106 to "Бокс камеры",
            107 to "Пешеходный переход",
            108 to "Контроль дронами",
            701 to "Внимание, дети!",
            702 to "Уступи дорогу",
            703 to "Знак СТОП",
            704 to "Населённый пункт",
            705 to "Конец нас. пункта",
            706 to "Ж/д переезд",
            707 to "Поворот направо",
            708 to "Ограничение высоты",
            709 to "Поворот налево",
            710 to "Обгон запрещён",
            711 to "Конец запрета обгона",
            712 to "АЗС",
            713 to "Электрозарядка",
            714 to "АЗС с зарядкой",
        )
        assertEquals(43, expected.size)
        assertEquals(expected.keys, HazardCatalog.hazardTypes)
        expected.forEach { (type, label) ->
            assertTrue("type $type should be hazard", HazardCatalog.isHazard(type))
            assertTrue("type $type should be known", HazardCatalog.isKnownType(type))
            assertEquals(label, HazardCatalog.labelFor(type))
        }
    }

    @Test
    fun `regular camera is known but not hazard and unknown or truck-only types are excluded`() {
        assertTrue(HazardCatalog.isRegularCamera(1))
        assertTrue(HazardCatalog.isKnownType(1))
        assertFalse(HazardCatalog.isHazard(1))
        assertNull(HazardCatalog.labelFor(1))

        listOf(0, 17, 171, 172, 99, -1).forEach { type ->
            assertFalse("type $type must be unknown", HazardCatalog.isKnownType(type))
            assertFalse(HazardCatalog.isHazard(type))
            assertNull(HazardCatalog.labelFor(type))
        }
    }

    @Test
    fun `stop-line and section helpers cover only their groups`() {
        assertTrue(HazardCatalog.isStopLine(3))
        assertFalse(HazardCatalog.isStopLine(2))
        assertFalse(HazardCatalog.isStopLine(1))
        listOf(4, 41, 42, 43).forEach { assertTrue(HazardCatalog.isSection(it)) }
        assertFalse(HazardCatalog.isSection(3))
        assertFalse(HazardCatalog.isSection(1))
        assertFalse(HazardCatalog.isHazard(1))
    }

    @Test
    fun `hazard types map to road-sign icon keys`() {
        val expected = mapOf(
            2 to "dps",
            3 to "stop_line",
            4 to "section",
            5 to "mobile",
            6 to "accident_area",
            7 to "dangerous_crossing",
            10 to "complex",
            11 to "bus_lane",
            12 to "shoulder",
            13 to "marking",
            14 to "tunnel",
            15 to "watch",
            16 to "dummy",
            18 to "no_stopping",
            41 to "section",
            42 to "section",
            43 to "section",
            61 to "road_works",
            62 to "rough_road",
            63 to "accident",
            64 to "speed_bump",
            65 to "speed_bump",
            66 to "tram_crossing",
            103 to "no_stop",
            104 to "hidden_patrol",
            105 to "mobile",
            106 to "camera_box",
            107 to "pedestrian",
            108 to "drone_control",
            701 to "children",
            702 to "give_way",
            703 to "stop_sign",
            704 to "settlement_start",
            705 to "settlement_end",
            706 to "railway_crossing",
            707 to "turn_right",
            708 to "height_limit",
            709 to "turn_left",
            710 to "no_overtaking",
            711 to "overtaking_allowed",
            712 to "gas_station",
            713 to "charging_station",
            714 to "gas_charging",
        )
        assertEquals(HazardCatalog.hazardTypes, expected.keys)
        expected.forEach { (type, key) ->
            assertEquals("type $type icon", key, HazardCatalog.signKeyFor(type))
        }
        assertEquals("complex", HazardCatalog.signKeyFor(999))
    }

    @Test
    fun `webVisibleAlert masks hazard alerts and passes regular camera alerts through`() {
        val hazard = CameraAlertState(
            level = CameraAlertLevel.IN_ZONE,
            cameraId = 7,
            cameraType = 107,
            speedLimitKmh = 0,
        )
        val regular = CameraAlertState(
            level = CameraAlertLevel.OVERSPEED,
            cameraId = 8,
            cameraType = 1,
            speedLimitKmh = 60,
            excessKmh = 20,
        )

        assertTrue(HazardCatalog.isHazard(hazard))
        assertFalse(HazardCatalog.isHazard(regular))
        assertFalse(HazardCatalog.isHazard(CameraAlertState.INACTIVE))
        assertEquals(CameraAlertState.INACTIVE, HazardCatalog.webVisibleAlert(hazard))
        assertSame(regular, HazardCatalog.webVisibleAlert(regular))
        assertSame(CameraAlertState.INACTIVE, HazardCatalog.webVisibleAlert(CameraAlertState.INACTIVE))
    }
}
