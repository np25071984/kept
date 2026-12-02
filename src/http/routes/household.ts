import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { acceptInvite, createInvite, deleteInvite, getSetup, issueApiKey, listApiKeys, revokeApiKey, updateMe, updateSetup } from '../../ledger/households.js'
import { deleteAccount, listMembers, removeMember, updateMember, type Deleted } from '../../ledger/members.js'
import type { App, RouteDeps } from '../app.js'
import { requestStatedLanguage } from '../../oauth/language.js'
import { IdParams } from '../../api/common.js'
import {
  AcceptBody, Accepted, ApiKey, ApiKeyBody, Invite, InviteBody, IssuedKey, DeleteMe, MePatch, MemberPatch, Members, Setup, SetupPatch,
} from '../../api/household.js'

export function householdRoutes(app: App, deps: RouteDeps) {
  const { run } = deps

  // A failed email can't undo a deletion that has committed, so it is only logged.
  const tellDeleted = async (request: FastifyRequest, person: Deleted, by: 'self' | 'owner') => {
    try {
      await deps.mailer.sendAccountDeleted({ ...person, by })
    } catch (error) {
      request.log.error(error, 'account deletion email not sent')
    }
  }

  app.get('/api/v1/setup', {
    schema: { tags: ['setup'], summary: 'The household\'s setup steps and whether the caller has been introduced.', response: { 200: Setup } },
  }, async (request) => run(request, (tx, caller) => getSetup(tx, caller)))

  app.patch('/api/v1/setup', {
    schema: { tags: ['setup'], summary: 'Save confirmed setup answers: the household\'s name, currency (before the first transaction) and time zone, owners only; step states; the introduction.', body: SetupPatch, response: { 200: Setup } },
  }, async (request) => run(request, (tx, caller) => updateSetup(tx, caller, request.body)))

  app.patch('/api/v1/me', {
    schema: { tags: ['setup'], summary: 'Change the caller\'s own name, language or summary emails. Returns the setup.', body: MePatch, response: { 200: Setup } },
  }, async (request) => run(request, (tx, caller) => updateMe(tx, caller, request.body)))

  app.delete('/api/v1/me', {
    schema: { tags: ['setup'], summary: 'Delete the caller\'s account and everything they logged, for good. Its only owner must make someone else an owner first; the only member deletes the household too.', body: DeleteMe },
  }, async (request, reply) => {
    await tellDeleted(request, await run(request, (tx, caller) => deleteAccount(tx, caller, request.body.confirm_email)), 'self')
    return reply.status(204).send()
  })

  app.get('/api/v1/members', {
    schema: { tags: ['setup'], summary: 'The household\'s members and open invites.', response: { 200: Members } },
  }, async (request) => run(request, (tx, caller) => listMembers(tx, caller)))

  app.patch('/api/v1/members/:id', {
    schema: { tags: ['setup'], summary: 'Owners only. Make a member an owner or a member; a household keeps at least one owner.', params: IdParams, body: MemberPatch, response: { 200: Members } },
  }, async (request) => run(request, (tx, caller) => updateMember(tx, caller, request.params.id, request.body.role)))

  app.delete('/api/v1/members/:id', {
    schema: { tags: ['setup'], summary: 'Owners only. Remove a member and everything they logged; not the last owner.', params: IdParams },
  }, async (request, reply) => {
    await tellDeleted(request, await run(request, (tx, caller) => removeMember(tx, caller, request.params.id)), 'owner')
    return reply.status(204).send()
  })

  app.post('/api/v1/invites', {
    schema: { tags: ['setup'], summary: 'Owners only. Invite a member by email; Kept emails them how to join and the address to add to their assistant.', body: InviteBody, response: { 201: Invite } },
  }, async (request, reply) => {
    reply.status(201)
    return run(request, (tx, caller) => createInvite(tx, caller, request.body.email, deps.mailer, deps.publicUrl))
  })

  app.delete('/api/v1/invites/:id', {
    schema: { tags: ['setup'], summary: 'Cancel an invite that hasn\'t been accepted.', params: IdParams },
  }, async (request, reply) => {
    await run(request, (tx, caller) => deleteInvite(tx, caller, request.params.id))
    return reply.status(204).send()
  })

  app.post('/api/v1/invites/accept', {
    config: { public: true },
    schema: { tags: ['setup'], summary: 'Accept an invite with the token from its link. Creates the member and returns their first API key.', body: AcceptBody, security: [], response: { 201: Accepted } },
  }, async (request, reply) => {
    reply.status(201)
    return acceptInvite(deps.db, request.body, requestStatedLanguage(request.headers.cookie, request.headers['accept-language']))
  })

  app.get('/api/v1/api-keys', {
    schema: { tags: ['api keys'], summary: 'The caller\'s active API keys.', response: { 200: z.object({ api_keys: z.array(ApiKey) }) } },
  }, async (request) => ({ api_keys: await run(request, (tx, caller) => listApiKeys(tx, caller)) }))

  app.post('/api/v1/api-keys', {
    schema: { tags: ['api keys'], summary: 'Create an API key for the caller. The key is shown only once.', body: ApiKeyBody, response: { 201: IssuedKey } },
  }, async (request, reply) => {
    reply.status(201)
    return run(request, (tx, caller) => issueApiKey(tx, caller.household_id, caller.user_id, request.body.name))
  })

  app.delete('/api/v1/api-keys/:id', {
    schema: { tags: ['api keys'], summary: 'Revoke one of the caller\'s API keys.', params: IdParams },
  }, async (request, reply) => {
    await run(request, (tx, caller) => revokeApiKey(tx, caller, request.params.id))
    return reply.status(204).send()
  })
}