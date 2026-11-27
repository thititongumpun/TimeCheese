import { describe, it, expect } from 'vitest'
import '../../src-tauri/scripts/msync-appsmith-core.js'
import '../../src-tauri/scripts/msync-park-core.js'

type MsyncCore = {
  buildExecutePayload: (
    act: { id: string; jsonPathKeys?: string[] },
    valueFn: (trimmedKey: string) => unknown,
  ) =>
    | { dto: { actionId: string; viewMode: boolean; paramProperties: Record<string, { datatype: unknown; blobIdentifiers: unknown[] }>; analyticsProperties: unknown }; parameterMap: Record<string, string>; parts: { key: string; value: string }[] }
    | { error: 'action-changed'; detail: string }
}

type ParkCore = {
  PARK_APP_ID: string
  PARK_DEFAULT_PAGES: { main: string; stampEmployee: string }
  normalizeVehicleType: (carType: string) => { typeVal: 1 | 2; dbLabel: string } | { error: string }
  validateCardNo: (card: string) => { card: string } | { error: string }
  matchRegisteredVehicle: (
    userRow: { car_license_plate?: string | null; motorbike_license_plate?: string | null } | null,
    carType: string,
    plate: string,
  ) => { typeVal: 1 | 2; plate: string } | { error: string }
  formatBangkokDate: (date?: Date) => string
  formatBangkokDateTime: (date?: Date) => string
  formatBangkokUs: (date?: Date) => string
  resolveParkDatetime: (actualTimeRows: { time_in?: string | null }[] | null | undefined, now?: Date) => string
  resolveParkPageId: (viewJson: unknown, fallback?: string) => string
  stampInsertValueResolver: (args: {
    cardNo: string
    plate: string
    typeVal: 1 | 2
    parkDatetime: string
    nowUs: string
    store: { userAccount?: string | null; rateId?: string | number | null; userCode?: string | number | null }
  }) => (trimmedKey: string) => unknown
}

const msyncCore = (globalThis as unknown as { __timesh1tMsyncCore: MsyncCore }).__timesh1tMsyncCore
const parkCore = (globalThis as unknown as { __timesh1tParkCore: ParkCore }).__timesh1tParkCore

describe('msync-park-core', () => {
  describe('normalizeVehicleType', () => {
    it('maps car and motorcycle variants including มอเตอร์ไซต์', () => {
      expect(parkCore.normalizeVehicleType('รถยนต์')).toEqual({ typeVal: 1, dbLabel: 'รถยนต์' })
      expect(parkCore.normalizeVehicleType('car')).toEqual({ typeVal: 1, dbLabel: 'รถยนต์' })
      expect(parkCore.normalizeVehicleType('มอเตอร์ไซต์')).toEqual({ typeVal: 2, dbLabel: 'รถจักรยานยนต์' })
      expect(parkCore.normalizeVehicleType('รถจักรยานยนต์')).toEqual({ typeVal: 2, dbLabel: 'รถจักรยานยนต์' })
      expect(parkCore.normalizeVehicleType('motorcycle')).toEqual({ typeVal: 2, dbLabel: 'รถจักรยานยนต์' })
    })

    it('returns error on invalid vehicle type', () => {
      expect(parkCore.normalizeVehicleType('bicycle')).toHaveProperty('error')
    })
  })

  describe('validateCardNo', () => {
    it('accepts numeric card strings and preserves leading zeros', () => {
      expect(parkCore.validateCardNo('123')).toEqual({ card: '123' })
      expect(parkCore.validateCardNo('007')).toEqual({ card: '007' })
    })

    it('rejects empty and non-digit card strings', () => {
      expect(parkCore.validateCardNo('')).toHaveProperty('error')
      expect(parkCore.validateCardNo('abc')).toHaveProperty('error')
      expect(parkCore.validateCardNo('12a')).toHaveProperty('error')
    })
  })

  describe('matchRegisteredVehicle', () => {
    const profile = {
      car_license_plate: '1กข 9999, กข 1234',
      motorbike_license_plate: 'มข 555',
    }

    it('matches exact and whitespace-normalized Thai plates', () => {
      expect(parkCore.matchRegisteredVehicle(profile, 'รถยนต์', 'กข 1234')).toEqual({
        typeVal: 1,
        plate: 'กข 1234',
      })
      expect(parkCore.matchRegisteredVehicle(profile, 'car', 'กข1234')).toEqual({
        typeVal: 1,
        plate: 'กข 1234',
      })
    })

    it('uses motorbike_license_plate for motorcycles', () => {
      expect(parkCore.matchRegisteredVehicle(profile, 'มอเตอร์ไซต์', 'มข555')).toEqual({
        typeVal: 2,
        plate: 'มข 555',
      })
    })

    it('fails loudly on mismatch or null plate field and never falls back to first plate', () => {
      expect(parkCore.matchRegisteredVehicle(profile, 'รถยนต์', 'ZZ 0000')).toEqual({
        error: 'Vehicle "ZZ 0000" not found in MSYNC registered vehicles',
      })
      expect(parkCore.matchRegisteredVehicle({ car_license_plate: null, motorbike_license_plate: null }, 'car', 'กข 1234')).toEqual({
        error: 'Vehicle "กข 1234" not found in MSYNC registered vehicles',
      })
    })
  })

  describe('resolveParkDatetime and Bangkok formatters', () => {
    it('prefers actualTimeRows[0].time_in when present', () => {
      const fixed = new Date('2026-11-27T02:05:09Z') // 09:05:09 Asia/Bangkok
      expect(parkCore.resolveParkDatetime([{ time_in: '2026-11-27 08:42:11' }], fixed)).toBe('2026-11-27 08:42:11')
    })

    it('falls back to YYYY-MM-DD HH:mm:ss in Asia/Bangkok when empty or null', () => {
      const fixed = new Date('2026-11-27T02:05:09Z') // +07:00 => 2026-11-27 09:05:09
      expect(parkCore.resolveParkDatetime([], fixed)).toBe('2026-11-27 09:05:09')
      expect(parkCore.resolveParkDatetime(null, fixed)).toBe('2026-11-27 09:05:09')
      expect(parkCore.formatBangkokDate(fixed)).toBe('2026-11-27')
    })
  })

  describe('resolveParkPageId', () => {
    it('finds StampForm_SJ_Employee dynamically and falls back to default', () => {
      expect(
        parkCore.resolveParkPageId({
          data: { pages: { data: [{ id: 'dynamic-stamp', slug: 'stampform-sj-employee', name: 'StampForm_SJ_Employee' }] } },
        }),
      ).toBe('dynamic-stamp')
      expect(parkCore.resolveParkPageId({})).toBe(parkCore.PARK_DEFAULT_PAGES.stampEmployee)
    })
  })

  describe('stampInsertValueResolver + buildExecutePayload', () => {
    const verbatimStampInsertKeys = [
      ' this.params.created_at ',
      'appsmith?.store?.userAccount || null',
      'appsmith.store.rateId || null',
      'appsmith?.store?.userAccount||null',
      'this.params.updated_at',
      'LicensePlate.selectedOptionValue || License.text',
      'Type.selectedOptionValue || TypeCopy1.selectedOptionValue',
      'this.params.park_datetime',
      'TicketNumber.text || TicketNumberCopy.text',
      'appsmith.store.userCode? String(appsmith.store.userCode) :null',
    ]

    it('builds exact StampInsert1 FormData payload with null and number datatypes preserved', () => {
      const resolver = parkCore.stampInsertValueResolver({
        cardNo: '123',
        plate: 'กข 1234',
        typeVal: 1,
        parkDatetime: '2026-11-27 08:42:11',
        nowUs: '11/27/2026, 9:00:00 AM',
        store: { userAccount: 'alice@mfec.co.th', rateId: null, userCode: 65001 },
      })

      const payload = msyncCore.buildExecutePayload(
        { id: '68903151bb43dc5da8220226', jsonPathKeys: verbatimStampInsertKeys },
        resolver,
      )
      expect('error' in payload).toBe(false)
      if ('error' in payload) return

      expect(payload.dto.actionId).toBe('68903151bb43dc5da8220226')
      expect(payload.dto.paramProperties.k2.datatype).toBe('null')
      expect(payload.dto.paramProperties.k6.datatype).toBe('number')
      expect(payload.parameterMap[' this.params.created_at ']).toBe('k0')
      expect(payload.parts).toEqual([
        { key: 'k0', value: '11/27/2026, 9:00:00 AM' },
        { key: 'k1', value: 'alice@mfec.co.th' },
        { key: 'k2', value: 'null' },
        { key: 'k3', value: 'alice@mfec.co.th' },
        { key: 'k4', value: '11/27/2026, 9:00:00 AM' },
        { key: 'k5', value: 'กข 1234' },
        { key: 'k6', value: '1' },
        { key: 'k7', value: '2026-11-27 08:42:11' },
        { key: 'k8', value: '123' },
        { key: 'k9', value: '65001' },
      ])
    })

    it('fails with action-changed when an unknown jsonPathKey appears', () => {
      const resolver = parkCore.stampInsertValueResolver({
        cardNo: '123',
        plate: 'กข 1234',
        typeVal: 1,
        parkDatetime: '2026-11-27 08:42:11',
        nowUs: '11/27/2026, 9:00:00 AM',
        store: { userAccount: 'alice@mfec.co.th', rateId: null, userCode: '65001' },
      })
      expect(
        msyncCore.buildExecutePayload({ id: '68903151bb43dc5da8220226', jsonPathKeys: ['unexpected.binding'] }, resolver),
      ).toEqual({ error: 'action-changed', detail: 'unexpected.binding' })
    })
  })
})
