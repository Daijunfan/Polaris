import { useCallback, useLayoutEffect, useRef, useState } from 'react'

export function useScrollFollow({ chatId, messages, busy }) {
  const scrollRef = useRef(null)
  const followRef = useRef(true)
  const scrollTopRef = useRef(0)
  const scrollHeightRef = useRef(0)
  const scrollWidthRef = useRef(0)
  const touchYRef = useRef(0)
  const scrollBottomRef = useRef(null)
  const [showLatest, setShowLatest] = useState(false)
  const hasMessages = Boolean(messages?.length)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (hasMessages && followRef.current && el) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
      scrollHeightRef.current = el.scrollHeight
      scrollBottomRef.current = null
      setShowLatest(false)
    } else if (el) {
      scrollHeightRef.current = el.scrollHeight
      setShowLatest(!followRef.current && el.scrollHeight - el.scrollTop - el.clientHeight > 80)
    }
  }, [messages, busy, hasMessages])

  useLayoutEffect(() => {
    const el = scrollRef.current
    const content = el?.querySelector('.messages')
    if (!content) return
    if (el.clientWidth > 0) scrollWidthRef.current = el.clientWidth
    let frame
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === 0 && el.clientWidth === 0) return
      cancelAnimationFrame(frame)
      if (el.scrollHeight <= el.clientHeight + 2) {
        followRef.current = true
        scrollBottomRef.current = null
        scrollHeightRef.current = el.scrollHeight
        setShowLatest(false)
        return
      }
      if (followRef.current) {
        frame = requestAnimationFrame(() => {
          if (followRef.current && el.clientHeight > 0) {
            el.scrollTop = el.scrollHeight
            scrollTopRef.current = el.scrollTop
            scrollHeightRef.current = el.scrollHeight
            setShowLatest(false)
          }
        })
      } else {
        scrollHeightRef.current = el.scrollHeight
        setShowLatest(el.scrollHeight - el.scrollTop - el.clientHeight > 80)
      }
    })
    observer.observe(content)
    observer.observe(el)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [chatId, hasMessages])

  const trackScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const resized = scrollWidthRef.current !== el.clientWidth
    scrollWidthRef.current = el.clientWidth
    const shrunk = el.scrollHeight < scrollHeightRef.current - 1
    const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 2
    const fitsViewport = el.scrollHeight <= el.clientHeight + 2
    const returning = scrollBottomRef.current != null && el.scrollHeight - el.clientHeight - el.scrollTop < 80
    if (fitsViewport) {
      followRef.current = true
      scrollBottomRef.current = null
    } else if (el.scrollTop < scrollTopRef.current && !resized && !shrunk && !atBottom) {
      followRef.current = false
      scrollBottomRef.current = null
    } else if (
      (el.scrollTop > scrollTopRef.current &&
        (returning || el.scrollTop >= (scrollBottomRef.current ?? el.scrollHeight - el.clientHeight) - 1)) ||
      (scrollBottomRef.current != null && atBottom)
    ) {
      followRef.current = true
      scrollBottomRef.current = null
    }
    scrollTopRef.current = el.scrollTop
    scrollHeightRef.current = el.scrollHeight
    setShowLatest(!followRef.current && el.scrollHeight - el.scrollTop - el.clientHeight > 80)
  }, [])

  const latest = useCallback(() => {
    followRef.current = true
    scrollBottomRef.current = null
    setShowLatest(false)
    const el = scrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
      scrollHeightRef.current = el.scrollHeight
    }
  }, [])

  const scrollIntent = useCallback(direction => {
    if (direction < 0) {
      followRef.current = false
      scrollBottomRef.current = null
    }
    if (direction > 0) {
      const el = scrollRef.current
      if (!el) return
      // New text can move the bottom before the browser delivers the scroll event.
      scrollBottomRef.current = el.scrollHeight - el.clientHeight
      if (el.scrollTop >= scrollBottomRef.current - 1) followRef.current = true
    }
  }, [])

  const wheelScroll = useCallback(event => {
    scrollIntent(event.deltaY)
  }, [scrollIntent])

  const touchStart = useCallback(event => {
    touchYRef.current = event.touches[0].clientY
  }, [])

  const touchScroll = useCallback(event => {
    const y = event.touches[0].clientY
    scrollIntent(touchYRef.current - y)
    touchYRef.current = y
  }, [scrollIntent])

  const keyScroll = useCallback(event => {
    if (event.defaultPrevented) return
    const target = event.target
    if (target && typeof target.closest === 'function') {
      if (
        target.isContentEditable ||
        target.closest(
          'input, textarea, select, button, a, summary, [role="tab"], [role="tablist"], [role="listbox"], [role="menu"], [role="combobox"], [role="slider"]',
        )
      ) {
        return
      }
    }
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) {
      scrollIntent(-1)
    }
    if (['ArrowDown', 'PageDown'].includes(event.key) || (event.key === ' ' && !event.shiftKey)) {
      scrollIntent(1)
    }
    if (event.key === 'End') followRef.current = true
  }, [scrollIntent])

  const isFollowing = useCallback(() => followRef.current, [])

  const followBottom = useCallback((hideIndicator = false) => {
    followRef.current = true
    scrollBottomRef.current = null
    if (hideIndicator) setShowLatest(false)
  }, [])

  const resetFollow = useCallback(() => {
    followRef.current = true
    scrollBottomRef.current = null
    scrollTopRef.current = 0
    scrollHeightRef.current = 0
  }, [])

  const resetToTop = useCallback(() => {
    followRef.current = true
    scrollBottomRef.current = null
    scrollTopRef.current = 0
    scrollHeightRef.current = 0
    setShowLatest(false)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [])

  const scrollToLastResult = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const reply = [...el.querySelectorAll('.assistant-message')].at(-1)
    const result = reply?.querySelector('.recommendations,.artifact')
    if (result) {
      el.scrollTop += result.getBoundingClientRect().top - el.getBoundingClientRect().top - 16
      scrollTopRef.current = el.scrollTop
      setShowLatest(el.scrollHeight - el.scrollTop - el.clientHeight > 80)
    }
  }, [])

  return {
    scrollRef,
    showLatest,
    isFollowing,
    trackScroll,
    latest,
    scrollIntent,
    wheelScroll,
    touchStart,
    touchScroll,
    keyScroll,
    followBottom,
    resetFollow,
    resetToTop,
    scrollToLastResult,
  }
}
