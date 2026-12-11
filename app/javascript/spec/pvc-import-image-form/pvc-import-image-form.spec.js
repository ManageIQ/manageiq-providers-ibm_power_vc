import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fetchMock from 'fetch-mock';
import { renderWithRedux } from '@@spec-helpers/mountForm';

import PvcImportImageForm from '../../components/pvc-import-image-form/pvc-import-image-form';

describe('PvcImportImageForm', () => {
  const recordId = '1';
  const optionsUrl = '/api/providers';
  const providersUrl = '/api/providers?expand=resources&attributes=id,name,type';
  const diskTypesUrl = `/api/providers/${recordId}/cloud_volume_types?expand=resources&attributes=id,name`;
  const imagesUrl = '/api/cloud_templates?expand=resources&attributes=id,name&filter[]=ems_id=2';
  const bucketsUrl = '/api/cloud_object_store_containers?expand=resources&attributes=name,ems_id&filter[]=ems_id=3';
  const postUrl = '/api/cloud_templates';

  let dispatchSpy;
  let addFlashSpy;
  let originalRecord;

  const renderForm = () => renderWithRedux(<PvcImportImageForm />);

  const submitForm = async() => {
    const call = dispatchSpy.mock.calls.find(([action]) => action.type === 'FormButtons.callbacks');
    await waitFor(() => { call[0].payload.addClicked(); });
  };

  const selectOption = async(user, label, optionName) => {
    const select = await screen.findByRole('combobox', { name: label });
    await within(select).findByRole('option', { name: optionName });
    await user.selectOptions(select, optionName);
  };

  const optionNames = (select) => within(select).getAllByRole('option').map((option) => option.textContent);

  beforeAll(() => {
    fetchMock.mockGlobal();
  });

  beforeEach(() => {
    originalRecord = ManageIQ.record;
    ManageIQ.record = { recordId };
    dispatchSpy = jest.spyOn(ManageIQ.redux.store, 'dispatch');
    addFlashSpy = jest.spyOn(window, 'add_flash').mockImplementation(() => true);

    // The form re-fetches providers and disk types on every render, so these routes must be reusable.
    fetchMock.route({ method: 'OPTIONS', url: optionsUrl }, {
      data: {
        supported_providers: [
          { type: 'Foo::CloudManager', kind: 'cloud' },
          { type: 'Foo::StorageManager', kind: 'storage' },
        ],
      },
    });
    fetchMock.get(providersUrl, {
      resources: [
        { id: '1', name: 'current-provider', type: 'Foo::CloudManager' },
        { id: '2', name: 'cloud-provider', type: 'Foo::CloudManager' },
        { id: '3', name: 'storage-provider', type: 'Foo::StorageManager' },
        { id: '4', name: 'unsupported-provider', type: 'Bar::InfraManager' },
      ],
    });
    fetchMock.get(diskTypesUrl, { resources: [{ id: '30', name: 'tier1' }] });
    fetchMock.get(imagesUrl, { resources: [{ id: '10', name: 'image10' }] });
    fetchMock.get(bucketsUrl, { resources: [{ id: '20', name: 'bucket20' }] });
  });

  afterEach(() => {
    ManageIQ.record = originalRecord;
    dispatchSpy.mockRestore();
    addFlashSpy.mockRestore();
    fetchMock.removeRoutes();
    fetchMock.callHistory.clear();
  });

  it('initializes the form buttons', async() => {
    renderForm();

    await waitFor(() => {
      expect(dispatchSpy).toHaveBeenCalledWith({
        type: 'FormButtons.init',
        payload: { newRecord: true, pristine: true },
      });
      expect(dispatchSpy).toHaveBeenCalledWith({
        type: 'FormButtons.customLabel',
        payload: 'Import',
      });
      expect(dispatchSpy).toHaveBeenCalledWith({
        type: 'FormButtons.callbacks',
        payload: { addClicked: expect.any(Function) },
      });
    });
  });

  it('loads the providers and disk types on render, without fetching images or buckets', async() => {
    renderForm();

    expect(await screen.findByRole('combobox', { name: 'Choose source provider' })).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchMock.callHistory.called(providersUrl)).toBe(true);
      expect(fetchMock.callHistory.called(diskTypesUrl)).toBe(true);
    });
    expect(fetchMock.callHistory.called(imagesUrl)).toBe(false);
    expect(fetchMock.callHistory.called(bucketsUrl)).toBe(false);
  });

  it('lists cloud providers as sources and storage providers as transient storage, excluding the current provider', async() => {
    renderForm();

    const source = await screen.findByRole('combobox', { name: 'Choose source provider' });
    const storage = await screen.findByRole('combobox', { name: 'Choose transient storage' });

    await waitFor(() => expect(optionNames(source)).toContain('cloud-provider'));
    await waitFor(() => expect(optionNames(storage)).toContain('storage-provider'));

    expect(optionNames(source)).not.toContain('current-provider');
    expect(optionNames(source)).not.toContain('storage-provider');
    expect(optionNames(source)).not.toContain('unsupported-provider');
    expect(optionNames(storage)).not.toContain('cloud-provider');
    expect(optionNames(storage)).not.toContain('current-provider');
    expect(optionNames(storage)).not.toContain('unsupported-provider');
  });

  it('defaults the workflow timeout to 3 hours', async() => {
    renderForm();

    expect(await screen.findByRole('combobox', { name: 'Workflow max. timeout' })).toHaveValue('3');
  });

  it('loads the images after a source provider is selected', async() => {
    const user = userEvent.setup();
    renderForm();

    await selectOption(user, 'Choose source provider', 'cloud-provider');

    await waitFor(() => expect(fetchMock.callHistory.called(imagesUrl)).toBe(true));
    expect(fetchMock.callHistory.called(bucketsUrl)).toBe(false);
    const images = await screen.findByRole('combobox', { name: 'Choose source image' });
    await waitFor(() => expect(optionNames(images)).toContain('image10'));
  });

  it('loads the buckets after a transient storage is selected', async() => {
    const user = userEvent.setup();
    renderForm();

    await selectOption(user, 'Choose transient storage', 'storage-provider');

    await waitFor(() => expect(fetchMock.callHistory.called(bucketsUrl)).toBe(true));
    expect(fetchMock.callHistory.called(imagesUrl)).toBe(false);
    const buckets = await screen.findByRole('combobox', { name: 'Choose storage bucket' });
    await waitFor(() => expect(optionNames(buckets)).toContain('bucket20'));
  });

  it('posts the import request and flashes a confirmation', async() => {
    const user = userEvent.setup();
    fetchMock.postOnce(postUrl, {});
    renderForm();

    await selectOption(user, 'Choose source provider', 'cloud-provider');
    await selectOption(user, 'Choose source image', 'image10');
    await selectOption(user, 'Choose transient storage', 'storage-provider');
    await selectOption(user, 'Choose storage bucket', 'bucket20');
    await selectOption(user, 'Choose disk type', 'tier1');
    await submitForm();

    await waitFor(() => expect(fetchMock.callHistory.called(postUrl, { method: 'POST' })).toBe(true));
    const body = JSON.parse(fetchMock.callHistory.lastCall(postUrl, { method: 'POST' }).options.body);
    expect(body).toEqual({
      src_provider_id: '2',
      src_image_id: '10',
      obj_storage_id: '3',
      bucket_id: '20',
      disk_type_id: '30',
      timeout: 3,
      action: 'import',
      dst_provider_id: recordId,
    });

    await waitFor(() => expect(addFlashSpy).toHaveBeenCalledWith('Image Import Request Submitted!'));
  });

  it('does not post when required fields are missing', async() => {
    fetchMock.postOnce(postUrl, {});
    renderForm();

    await screen.findByRole('combobox', { name: 'Choose source provider' });
    await submitForm();

    expect(fetchMock.callHistory.called(postUrl, { method: 'POST' })).toBe(false);
    expect(addFlashSpy).not.toHaveBeenCalled();
  });
});
