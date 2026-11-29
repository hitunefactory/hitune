import React, { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Wallet,
  Plus,
  Receipt,
} from 'lucide-react'
import { dataService } from '../../services/dataService'
import { Payment, Order, PaymentMethod } from '../../types/database'
import { useAuth } from '../../contexts/AuthContext'
import { formatBengaliDate, formatBengaliNumber, formatCurrency, getOrderDisplayNames } from '../../lib/utils'
import { PAYMENT_METHOD_MAP_BN } from '../../lib/constants'
import { useBackOverlay } from '../../hooks/useBackOverlay'
import { CustomSelect } from '../../components/ui/CustomSelect'

export const AccountingPage: React.FC = () => {
  const { user } = useAuth()
  const [payments, setPayments] = useState<Payment[]>([])
  const [orders, setOrders] = useState<Order[]>([])

  // Active view tab
  const [searchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState<'income' | 'summary'>(
    tabParam === 'income' ? 'income' : 'summary'
  )

  useEffect(() => {
    setActiveTab(tabParam === 'income' ? 'income' : 'summary')
  }, [tabParam])

  // Payment Modal
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [selectedOrderId, setSelectedOrderId] = useState('')
  const [payAmount, setPayAmount] = useState<number>(0)
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH')
  const [submittingPayment, setSubmittingPayment] = useState(false)

  useBackOverlay(showPaymentModal, () => setShowPaymentModal(false))

  const getDueOrders = (list: Order[]) =>
    list.filter((o) => Number(o.due_amount) > 0 && o.overall_status !== 'CANCELLED')

  const loadFinancialData = async () => {
    try {
      const [payList, ordList] = await Promise.all([
        dataService.getPayments(),
        dataService.getOrders(),
      ])
      setPayments(payList)
      setOrders(ordList)

      const nextDueOrders = getDueOrders(ordList)
      setSelectedOrderId((prev) => {
        if (prev && nextDueOrders.some((o) => o.id === prev)) return prev
        return nextDueOrders[0]?.id || ''
      })
    } catch (err) {
      console.error('Failed to load financials:', err)
    }
  }

  useEffect(() => {
    loadFinancialData()
    const handleSync = () => {
      loadFinancialData()
    }
    window.addEventListener('hitune:data-synced', handleSync)
    return () => window.removeEventListener('hitune:data-synced', handleSync)
  }, [])

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedOrderId || payAmount <= 0 || submittingPayment) return

    const targetOrder = orders.find((o) => o.id === selectedOrderId)
    setSubmittingPayment(true)
    try {
      await dataService.recordPayment({
        order_id: selectedOrderId,
        order_number: targetOrder?.order_number,
        amount: Number(payAmount),
        payment_method: payMethod,
        recorded_by: user?.id,
      })
      setShowPaymentModal(false)
      setPayAmount(0)
      await loadFinancialData()
    } catch (err) {
      console.error('Record payment failed:', err)
    } finally {
      setSubmittingPayment(false)
    }
  }

  // Financial Calculations
  const dueOrders = getDueOrders(orders)
  const totalReceived = payments.reduce((sum, p) => sum + Number(p.amount), 0)
  const totalDue = orders.reduce((sum, o) => sum + Number(o.due_amount), 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <Wallet className="h-6 w-6 text-emerald-400" />
            <span>হিসাব ও পেমেন্ট</span>
          </h1>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setShowPaymentModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-xl shadow-md transition"
          >
            <Plus className="h-4 w-4" />
            <span>পেমেন্ট রসিদ</span>
          </button>
        </div>
      </div>

      {/* Financial Metric Cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-600/15 to-emerald-500/5 border border-emerald-500/30 space-y-1 shadow-lg">
          <span className="text-xs text-emerald-300 font-medium block">আদায়কৃত পেমেন্ট</span>
          <div className="text-xl sm:text-2xl font-bold text-white flex items-baseline gap-1">
            <span className="text-emerald-400">৳</span>
            <span>{formatBengaliNumber(totalReceived)}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-gradient-to-br from-amber-600/15 to-amber-500/5 border border-amber-500/30 space-y-1 shadow-lg">
          <span className="text-xs text-amber-300 font-medium block">বকেয়া টাকা</span>
          <div className="text-xl sm:text-2xl font-bold text-white flex items-baseline gap-1">
            <span className="text-amber-400">৳</span>
            <span>{formatBengaliNumber(totalDue)}</span>
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-2 overflow-x-auto">
        <button
          onClick={() => setActiveTab('summary')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
            activeTab === 'summary'
              ? 'bg-blue-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          সামগ্রিক বিবরণ
        </button>
        <button
          onClick={() => setActiveTab('income')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'income'
              ? 'bg-emerald-600 text-white shadow-md'
              : 'text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
        >
          <span>পেমেন্ট প্রাপ্তি খাতা</span>
          <span className="px-1.5 py-0.2 rounded-full bg-slate-950 text-[10px]">
            {formatBengaliNumber(payments.length)}
          </span>
        </button>
      </div>

      {/* TAB 1: SUMMARY */}
      {activeTab === 'summary' && (
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 shadow-xl space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-white text-sm flex items-center gap-2">
              <Receipt className="h-4 w-4 text-emerald-400" />
              <span>সর্বশেষ পেমেন্ট জমা</span>
            </h3>
            <span className="text-xs text-emerald-400 font-semibold">{formatCurrency(totalReceived)}</span>
          </div>

          <div className="divide-y divide-slate-800/60 max-h-96 overflow-y-auto pr-1">
            {payments.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                এখনো কোনো পেমেন্ট জমা হয়নি।
              </div>
            ) : (
              payments.slice(0, 8).map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-semibold text-slate-200">{p.order_number || 'অর্ডার পেমেন্ট'}</div>
                    <div className="text-[11px] text-slate-400">
                      {PAYMENT_METHOD_MAP_BN[p.payment_method]} • {formatBengaliDate(p.payment_date)}
                    </div>
                  </div>
                  <div className="font-bold text-emerald-400 text-sm">
                    +{formatCurrency(p.amount)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PAYMENTS LIST */}
      {activeTab === 'income' && (
        <div className="rounded-2xl bg-slate-900/80 border border-slate-800 overflow-hidden shadow-xl">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between">
            <h3 className="font-bold text-white text-sm">সকল পেমেন্ট প্রাপ্তি বিবরণী</h3>
            <span className="text-xs text-slate-400">মোট প্রাপ্তি: {formatCurrency(totalReceived)}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#0b1120]/80 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-semibold">তারিখ</th>
                  <th className="py-3 px-4 font-semibold">অর্ডার নং</th>
                  <th className="py-3 px-4 font-semibold">পেমেন্ট মাধ্যম</th>
                  <th className="py-3 px-4 font-semibold">ট্রানজেকশন রেফারেন্স</th>
                  <th className="py-3 px-4 font-semibold">মন্তব্য</th>
                  <th className="py-3 px-4 font-semibold text-right">টাকা</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-300">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4 whitespace-nowrap text-slate-400">
                      {formatBengaliDate(p.payment_date)}
                    </td>
                    <td className="py-3 px-4 font-bold text-white whitespace-nowrap">
                      {p.order_number || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                        {PAYMENT_METHOD_MAP_BN[p.payment_method]}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-400 font-mono">
                      {p.transaction_reference || '—'}
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-400">
                      {p.notes || '—'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap font-bold text-emerald-400">
                      {formatCurrency(p.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* RECORD PAYMENT MODAL */}
      {showPaymentModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0f172a] border border-slate-800 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="font-bold text-white text-sm">নতুন পেমেন্ট রসিদ তৈরি</h3>
              <button onClick={() => setShowPaymentModal(false)} className="text-slate-400 hover:text-white">✕</button>
            </div>

            <form onSubmit={handleCreatePayment} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-300">অর্ডার নির্বাচন করুন</label>
                <CustomSelect
                  value={selectedOrderId}
                  onChange={setSelectedOrderId}
                  title="বকেয়া অর্ডার নির্বাচন করুন"
                  placeholder={dueOrders.length === 0 ? 'কোনো বকেয়া অর্ডার নেই' : 'অর্ডার বেছে নিন...'}
                  searchPlaceholder="অর্ডার নং, ক্লায়েন্ট বা গানের নাম..."
                  disabled={dueOrders.length === 0}
                  options={dueOrders.map((o) => {
                    const { primaryName, songTitle } = getOrderDisplayNames(o)
                    return {
                      value: o.id,
                      label: `${primaryName} (${o.order_number})`,
                      description: `${songTitle ? `${songTitle} • ` : ''}বকেয়া: ${formatCurrency(o.due_amount)}`,
                    }
                  })}
                />
                {dueOrders.length === 0 && (
                  <p className="text-[11px] text-amber-400 pt-0.5">
                    বর্তমানে কোনো অর্ডারে বকেয়া টাকা অবশিষ্ট নেই।
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-300">টাকার পরিমাণ (৳)</label>
                <input
                  type="number"
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  min="1"
                  required
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-emerald-400 font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-300">পেমেন্ট মাধ্যম</label>
                <CustomSelect
                  value={payMethod}
                  onChange={(val) => setPayMethod(val as PaymentMethod)}
                  title="পেমেন্ট মাধ্যম নির্বাচন করুন"
                  searchable={false}
                  options={Object.entries(PAYMENT_METHOD_MAP_BN).map(([k, v]) => ({
                    value: k as PaymentMethod,
                    label: v,
                  }))}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="px-4 py-2 bg-slate-900 text-slate-300 rounded-xl text-xs"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment || !selectedOrderId || dueOrders.length === 0}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold disabled:opacity-50"
                >
                  {submittingPayment ? 'জমা হচ্ছে...' : 'পেমেন্ট জমা করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
