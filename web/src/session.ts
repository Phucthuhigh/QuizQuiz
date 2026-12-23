import { useQuery } from '@tanstack/react-query'
import { api, type User } from './api.ts'

export const useSession = () =>
  useQuery({ queryKey: ['me'], queryFn: async () => (await api.get<{ user: User | null }>('/auth/me')).user, staleTime: 60_000 })

/** The signed-in user. Only for pages inside the signed-in shell. */
export const useUser = () => useSession().data!
