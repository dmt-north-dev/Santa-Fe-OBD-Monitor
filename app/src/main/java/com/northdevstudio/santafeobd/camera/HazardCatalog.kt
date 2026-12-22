package com.northdevstudio.santafeobd.camera

object HazardCatalog {
    const val REGULAR_CAMERA_TYPE = 1
    const val PLATON_TYPE = 17
    const val STOP_LINE_TYPE = 3
    const val ROUGH_ROAD_TYPE = 62
    const val SPEED_BUMP_TYPE = 64
    const val SPEED_BUMPS_TYPE = 65
    const val TRAM_CROSSING_TYPE = 66
    const val RAILWAY_CROSSING_TYPE = 706

    private val SECTION_TYPES = setOf(4, 41, 42, 43)

    private val HAZARD_LABELS: Map<Int, String> = mapOf(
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

    val hazardTypes: Set<Int> get() = HAZARD_LABELS.keys

    fun isRegularCamera(type: Int): Boolean = type == REGULAR_CAMERA_TYPE

    fun isHazard(type: Int): Boolean = type in HAZARD_LABELS

    fun isKnownType(type: Int): Boolean = isRegularCamera(type) || isHazard(type)

    fun isStopLine(type: Int): Boolean = type == STOP_LINE_TYPE

    fun isSection(type: Int): Boolean = type in SECTION_TYPES

    fun labelFor(type: Int): String? = HAZARD_LABELS[type]

    /** Road-sign icon key shared by the native pill renderer and the web simulation. */
    fun signKeyFor(type: Int): String = when (type) {
        2 -> "dps"
        3 -> "stop_line"
        4, 41, 42, 43 -> "section"
        5, 105 -> "mobile"
        6 -> "accident_area"
        7 -> "dangerous_crossing"
        10 -> "complex"
        11 -> "bus_lane"
        12 -> "shoulder"
        13 -> "marking"
        14 -> "tunnel"
        15 -> "watch"
        16 -> "dummy"
        18 -> "no_stopping"
        61 -> "road_works"
        62 -> "rough_road"
        63 -> "accident"
        64, 65 -> "speed_bump"
        66 -> "tram_crossing"
        103 -> "no_stop"
        104 -> "hidden_patrol"
        106 -> "camera_box"
        107 -> "pedestrian"
        108 -> "drone_control"
        701 -> "children"
        702 -> "give_way"
        703 -> "stop_sign"
        704 -> "settlement_start"
        705 -> "settlement_end"
        706 -> "railway_crossing"
        707 -> "turn_right"
        708 -> "height_limit"
        709 -> "turn_left"
        710 -> "no_overtaking"
        711 -> "overtaking_allowed"
        712 -> "gas_station"
        713 -> "charging_station"
        714 -> "gas_charging"
        else -> "complex"
    }

    fun isHazard(alert: CameraAlertState): Boolean =
        alert.cameraType?.let(::isHazard) == true

    fun webVisibleAlert(alert: CameraAlertState): CameraAlertState =
        if (isHazard(alert)) CameraAlertState.INACTIVE else alert
}
